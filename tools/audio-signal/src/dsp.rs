//! Allocation-free-per-window level and spectrum analysis for stereo S32_LE PCM.

use std::f64::consts::PI;

pub const BAND_COUNT: usize = 24;

const CHANNELS: usize = 2;
const FRAME_BYTES: usize = CHANNELS * std::mem::size_of::<i32>();
const PCM_SCALE: f64 = 1.0 / 2_147_483_648.0;
const MIN_DBFS: f64 = -120.0;
const SPECTRUM_MIN_HZ: f64 = 60.0;
const SPECTRUM_MAX_HZ: f64 = 16_000.0;
const MAX_SPECTRUM_SIZE: usize = 16_384;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Analysis {
    pub sample_rate: u32,
    pub peak_dbfs: [f64; 2],
    pub rms_dbfs: [f64; 2],
    pub spectrum_dbfs: Option<[f64; BAND_COUNT]>,
}

#[derive(Clone, Copy, Debug, Default)]
struct Complex {
    re: f64,
    im: f64,
}

impl Complex {
    fn scale(self, factor: f64) -> Self {
        Self {
            re: self.re * factor,
            im: self.im * factor,
        }
    }

    fn norm_squared(self) -> f64 {
        self.re * self.re + self.im * self.im
    }
}

#[derive(Debug)]
struct FftStage {
    length: usize,
    twiddle_start: usize,
}

#[derive(Debug)]
struct SpectrumBin {
    index: usize,
    band: usize,
    scale: f64,
}

#[derive(Debug)]
struct SpectrumPlan {
    size: usize,
    bit_reversed: Vec<usize>,
    stages: Vec<FftStage>,
    twiddles: Vec<Complex>,
    window: Vec<f64>,
    bins: Vec<SpectrumBin>,
}

impl SpectrumPlan {
    fn new(sample_rate: u32) -> Option<Self> {
        if sample_rate == 0 {
            return None;
        }

        let size = spectrum_size_for_rate(sample_rate);
        let bits = size.trailing_zeros();
        let bit_reversed = (0..size)
            .map(|index| reverse_low_bits(index, bits))
            .collect();

        let mut stages = Vec::with_capacity(bits as usize);
        let mut twiddles = Vec::with_capacity(size - 1);
        let mut length = 2;
        while length <= size {
            let half = length / 2;
            stages.push(FftStage {
                length,
                twiddle_start: twiddles.len(),
            });
            twiddles.extend((0..half).map(|offset| {
                let angle = -2.0 * PI * offset as f64 / length as f64;
                Complex {
                    re: angle.cos(),
                    im: angle.sin(),
                }
            }));
            length *= 2;
        }

        let window: Vec<_> = (0..size)
            .map(|index| 0.5 - 0.5 * (2.0 * PI * index as f64 / (size - 1) as f64).cos())
            .collect();
        let window_energy: f64 = window.iter().map(|value| value * value).sum();

        let ratio = (SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ).powf(1.0 / BAND_COUNT as f64);
        let edges: Vec<_> = (0..=BAND_COUNT)
            .map(|index| SPECTRUM_MIN_HZ * ratio.powi(index as i32))
            .collect();
        let maximum = SPECTRUM_MAX_HZ.min(sample_rate as f64 / 2.0);
        let mut bins = Vec::with_capacity(size / 2);
        for index in 1..=size / 2 {
            let frequency = index as f64 * sample_rate as f64 / size as f64;
            if frequency < SPECTRUM_MIN_HZ || frequency > maximum {
                continue;
            }
            let band = BAND_COUNT
                .saturating_sub(1)
                .min((frequency / SPECTRUM_MIN_HZ).log(ratio) as usize);
            if frequency < edges[band] || frequency > edges[band + 1] * (1.0 + 1e-12) {
                continue;
            }
            let one_sided = if index == size / 2 { 1.0 } else { 2.0 };
            bins.push(SpectrumBin {
                index,
                band,
                // Packed-real identity:
                // mean(|L|^2, |R|^2) = (|Z[k]|^2 + |Z[-k]|^2) / 4.
                scale: one_sided / (4.0 * size as f64 * window_energy),
            });
        }

        Some(Self {
            size,
            bit_reversed,
            stages,
            twiddles,
            window,
            bins,
        })
    }
}

#[derive(Debug)]
pub struct Analyzer {
    sample_rate: u32,
    level_count: u64,
    level_peak: [f64; CHANNELS],
    level_sum_squares: [f64; CHANNELS],
    spectrum_plan: Option<SpectrumPlan>,
    spectrum_history: Vec<Complex>,
    spectrum_len: usize,
    spectrum_next: usize,
    fft_buffer: Vec<Complex>,
}

impl Analyzer {
    pub fn new(sample_rate: u32, spectrum: bool) -> Self {
        let spectrum_plan = if spectrum {
            SpectrumPlan::new(sample_rate)
        } else {
            None
        };
        let spectrum_size = spectrum_plan.as_ref().map_or(0, |plan| plan.size);
        Self {
            sample_rate,
            level_count: 0,
            level_peak: [0.0; CHANNELS],
            level_sum_squares: [0.0; CHANNELS],
            spectrum_plan,
            spectrum_history: vec![Complex::default(); spectrum_size],
            spectrum_len: 0,
            spectrum_next: 0,
            fft_buffer: vec![Complex::default(); spectrum_size],
        }
    }

    /// Add complete interleaved stereo S32_LE frames.
    ///
    /// An empty or partial-frame input is rejected before any analyzer state is
    /// changed, so a truncated USB transfer cannot skew the channels.
    pub fn push_pcm(&mut self, pcm: &[u8]) -> bool {
        if pcm.is_empty() || pcm.len() % FRAME_BYTES != 0 {
            return false;
        }

        for frame in pcm.chunks_exact(FRAME_BYTES) {
            let left = i32::from_le_bytes(frame[0..4].try_into().expect("four-byte channel"))
                as f64
                * PCM_SCALE;
            let right = i32::from_le_bytes(frame[4..8].try_into().expect("four-byte channel"))
                as f64
                * PCM_SCALE;
            let channels = [left, right];
            for (channel, sample) in channels.into_iter().enumerate() {
                self.level_peak[channel] = self.level_peak[channel].max(sample.abs());
                self.level_sum_squares[channel] += sample * sample;
            }
            self.level_count += 1;

            if !self.spectrum_history.is_empty() {
                self.spectrum_history[self.spectrum_next] = Complex {
                    re: left,
                    im: right,
                };
                self.spectrum_next = (self.spectrum_next + 1) % self.spectrum_history.len();
                self.spectrum_len = (self.spectrum_len + 1).min(self.spectrum_history.len());
            }
        }
        true
    }

    /// Return the current level window and clear only its accumulators.
    ///
    /// Spectrum history continues rolling between calls. A fresh spectrum is
    /// returned only when selected and after one complete FFT window has warmed
    /// up; callers can retain the most recent spectrum on intervening takes.
    pub fn take(&mut self, analyze_spectrum: bool) -> Option<Analysis> {
        if self.level_count == 0 {
            return None;
        }

        let count = self.level_count as f64;
        let spectrum_dbfs = if analyze_spectrum {
            self.analyze_spectrum()
        } else {
            None
        };
        let analysis = Analysis {
            sample_rate: self.sample_rate,
            peak_dbfs: self.level_peak.map(dbfs_amplitude),
            rms_dbfs: self
                .level_sum_squares
                .map(|sum_squares| dbfs_amplitude((sum_squares / count).sqrt())),
            spectrum_dbfs,
        };
        self.clear_levels();
        Some(analysis)
    }

    /// Clear captured samples while retaining the sample-rate-specific FFT plan
    /// and all allocated buffers for reuse.
    pub fn reset(&mut self) {
        self.clear_levels();
        self.spectrum_len = 0;
        self.spectrum_next = 0;
    }

    fn clear_levels(&mut self) {
        self.level_count = 0;
        self.level_peak = [0.0; CHANNELS];
        self.level_sum_squares = [0.0; CHANNELS];
    }

    fn analyze_spectrum(&mut self) -> Option<[f64; BAND_COUNT]> {
        let plan = self.spectrum_plan.as_ref()?;
        if self.spectrum_len < plan.size {
            return None;
        }

        // Once full, spectrum_next points at the oldest ring-buffer sample.
        // Populate the reusable FFT buffer directly in bit-reversed order.
        for output_index in 0..plan.size {
            let input_index = plan.bit_reversed[output_index];
            let history_index = (self.spectrum_next + input_index) % plan.size;
            self.fft_buffer[output_index] =
                self.spectrum_history[history_index].scale(plan.window[input_index]);
        }
        fft_in_place(&mut self.fft_buffer, plan);

        let mut powers = [0.0; BAND_COUNT];
        for bin in &plan.bins {
            let packed_power = self.fft_buffer[bin.index].norm_squared()
                + self.fft_buffer[plan.size - bin.index].norm_squared();
            powers[bin.band] += bin.scale * packed_power;
        }
        Some(powers.map(dbfs_power))
    }
}

fn spectrum_size_for_rate(sample_rate: u32) -> usize {
    // About 24 Hz/bin keeps every logarithmic display band populated through
    // the supported 384 kHz rate while bounding work on the target Raspberry Pi.
    let target = (sample_rate as u64).div_ceil(24).max(1024);
    let mut size = 1usize;
    while size < target as usize && size < MAX_SPECTRUM_SIZE {
        size <<= 1;
    }
    size.min(MAX_SPECTRUM_SIZE)
}

fn reverse_low_bits(mut value: usize, bits: u32) -> usize {
    let mut reversed = 0;
    for _ in 0..bits {
        reversed = (reversed << 1) | (value & 1);
        value >>= 1;
    }
    reversed
}

fn fft_in_place(values: &mut [Complex], plan: &SpectrumPlan) {
    for stage in &plan.stages {
        let half = stage.length / 2;
        for start in (0..values.len()).step_by(stage.length) {
            for offset in 0..half {
                let even = values[start + offset];
                let input = values[start + offset + half];
                let factor = plan.twiddles[stage.twiddle_start + offset];
                let odd = Complex {
                    re: input.re * factor.re - input.im * factor.im,
                    im: input.re * factor.im + input.im * factor.re,
                };
                values[start + offset] = Complex {
                    re: even.re + odd.re,
                    im: even.im + odd.im,
                };
                values[start + offset + half] = Complex {
                    re: even.re - odd.re,
                    im: even.im - odd.im,
                };
            }
        }
    }
}

fn dbfs_amplitude(value: f64) -> f64 {
    if !value.is_finite() || value <= 0.0 {
        return MIN_DBFS;
    }
    (20.0 * value.log10()).clamp(MIN_DBFS, 0.0)
}

fn dbfs_power(value: f64) -> f64 {
    if !value.is_finite() || value <= 0.0 {
        return MIN_DBFS;
    }
    (10.0 * value.log10()).clamp(MIN_DBFS, 0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pcm_frame(left: i32, right: i32) -> [u8; FRAME_BYTES] {
        let mut frame = [0; FRAME_BYTES];
        frame[..4].copy_from_slice(&left.to_le_bytes());
        frame[4..].copy_from_slice(&right.to_le_bytes());
        frame
    }

    fn push_tones(
        analyzer: &mut Analyzer,
        frames: usize,
        left_hz: f64,
        left_amplitude: f64,
        right_hz: f64,
        right_amplitude: f64,
        phases: [f64; 2],
    ) {
        let mut pcm = Vec::with_capacity(frames * FRAME_BYTES);
        for index in 0..frames {
            let time = index as f64 / analyzer.sample_rate as f64;
            let left = (left_amplitude
                * i32::MAX as f64
                * (2.0 * PI * left_hz * time + phases[0]).sin()) as i32;
            let right = (right_amplitude
                * i32::MAX as f64
                * (2.0 * PI * right_hz * time + phases[1]).sin()) as i32;
            pcm.extend_from_slice(&pcm_frame(left, right));
        }
        assert!(analyzer.push_pcm(&pcm));
    }

    #[test]
    fn known_amplitudes_have_independent_peak_and_rms() {
        let mut analyzer = Analyzer::new(48_000, false);
        let mut pcm = Vec::new();
        pcm.extend_from_slice(&pcm_frame(i32::MIN, 1 << 30));
        pcm.extend_from_slice(&pcm_frame(i32::MIN, -(1 << 30)));
        assert!(analyzer.push_pcm(&pcm));

        let analysis = analyzer.take(false).unwrap();
        assert!((analysis.peak_dbfs[0] - 0.0).abs() < 1e-12);
        assert!((analysis.rms_dbfs[0] - 0.0).abs() < 1e-12);
        assert!((analysis.peak_dbfs[1] - -6.020_599_913_279_624).abs() < 1e-12);
        assert!((analysis.rms_dbfs[1] - -6.020_599_913_279_624).abs() < 1e-12);
        assert_eq!(analysis.spectrum_dbfs, None);
    }

    #[test]
    fn incomplete_input_is_rejected_all_or_none() {
        let mut analyzer = Analyzer::new(48_000, false);
        assert!(analyzer.push_pcm(&pcm_frame(1 << 30, 1 << 29)));
        assert!(!analyzer.push_pcm(&[0; FRAME_BYTES - 1]));
        let analysis = analyzer.take(false).unwrap();
        assert!((analysis.peak_dbfs[0] - -6.020_599_913_279_624).abs() < 1e-12);
        assert!((analysis.peak_dbfs[1] - -12.041_199_826_559_248).abs() < 1e-12);
    }

    #[test]
    fn packed_fft_preserves_opposite_phase_and_different_channel_tones() {
        let mut opposite = Analyzer::new(48_000, true);
        let size = opposite.spectrum_plan.as_ref().unwrap().size;
        push_tones(
            &mut opposite,
            size,
            1_000.0,
            0.5,
            1_000.0,
            0.5,
            [0.2, 0.2 + PI],
        );
        let opposite_bands = opposite.take(true).unwrap().spectrum_dbfs.unwrap();

        let mut different = Analyzer::new(48_000, true);
        push_tones(
            &mut different,
            size,
            1_000.0,
            0.5,
            4_000.0,
            0.5,
            [0.2, -0.7],
        );
        let different_bands = different.take(true).unwrap().spectrum_dbfs.unwrap();

        let ratio = (SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ).powf(1.0 / BAND_COUNT as f64);
        let band_for = |frequency: f64| {
            (frequency / SPECTRUM_MIN_HZ)
                .log(ratio)
                .floor()
                .min((BAND_COUNT - 1) as f64) as usize
        };
        let one_khz = band_for(1_000.0);
        let four_khz = band_for(4_000.0);
        assert!(opposite_bands[one_khz] > -12.0, "{opposite_bands:?}");
        assert!(different_bands[one_khz] > -16.0, "{different_bands:?}");
        assert!(different_bands[four_khz] > -16.0, "{different_bands:?}");
    }

    #[test]
    fn high_rate_plans_cover_every_display_band() {
        for sample_rate in [352_800, 384_000] {
            let plan = SpectrumPlan::new(sample_rate).unwrap();
            let mut populated = [false; BAND_COUNT];
            for bin in &plan.bins {
                populated[bin.band] = true;
            }
            assert!(
                populated.into_iter().all(|value| value),
                "{sample_rate} Hz plan left bands empty: {populated:?}"
            );
        }
    }

    #[test]
    fn high_rate_spectrum_preserves_low_bass() {
        for sample_rate in [352_800, 384_000] {
            let mut analyzer = Analyzer::new(sample_rate, true);
            let size = analyzer.spectrum_plan.as_ref().unwrap().size;
            push_tones(&mut analyzer, size, 65.0, 0.5, 65.0, 0.5, [0.1, -0.3]);
            let bands = analyzer.take(true).unwrap().spectrum_dbfs.unwrap();
            assert!(
                bands[0] > -20.0,
                "{sample_rate} Hz lost a 65 Hz tone: {bands:?}"
            );
        }
    }

    #[test]
    fn matches_python_synthetic_fixture() {
        let mut analyzer = Analyzer::new(48_000, true);
        let size = analyzer.spectrum_plan.as_ref().unwrap().size;
        // Force the fixed-size history to wrap; only the newest `size` samples
        // should be windowed, matching Python's bounded deque.
        assert!(analyzer.push_pcm(&vec![0; 137 * FRAME_BYTES]));
        push_tones(
            &mut analyzer,
            size,
            997.0,
            0.5,
            3_125.0,
            0.25,
            [0.31, -0.77],
        );
        let actual = analyzer.take(true).unwrap().spectrum_dbfs.unwrap();
        let expected = [
            -115.759_919_031_957_51,
            -115.539_423_171_838_38,
            -115.258_351_127_959_73,
            -114.918_114_336_685_28,
            -111.277_606_361_063_6,
            -110.260_329_880_380_41,
            -106.902_707_594_936_09,
            -104.603_992_845_425_95,
            -100.008_394_270_055_46,
            -91.873_805_702_585_61,
            -78.799_274_436_899_42,
            -30.137_269_924_780_09,
            -12.109_053_867_719_5,
            -80.785_967_572_609_79,
            -100.177_259_930_172_21,
            -108.160_756_044_219_33,
            -20.105_697_162_364_635,
            -22.316_994_838_714_017,
            -115.032_880_479_014_71,
            -120.0,
            -120.0,
            -120.0,
            -120.0,
            -120.0,
        ];
        for (index, (actual, expected)) in actual.into_iter().zip(expected).enumerate() {
            assert!(
                (actual - expected).abs() < 1e-8,
                "band {index}: {actual} != {expected}"
            );
        }
    }

    #[test]
    fn take_resets_levels_but_reset_also_clears_spectrum_warmup() {
        let mut analyzer = Analyzer::new(48_000, true);
        let size = analyzer.spectrum_plan.as_ref().unwrap().size;

        push_tones(
            &mut analyzer,
            size / 2,
            1_000.0,
            0.5,
            1_000.0,
            0.25,
            [0.0, 0.0],
        );
        assert_eq!(analyzer.take(true).unwrap().spectrum_dbfs, None);
        assert!(analyzer.take(false).is_none());

        push_tones(
            &mut analyzer,
            size / 2,
            1_000.0,
            0.25,
            1_000.0,
            0.125,
            [0.0, 0.0],
        );
        let second = analyzer.take(true).unwrap();
        assert!(second.spectrum_dbfs.is_some());
        assert!((second.peak_dbfs[0] - -12.041_199_826_559_248).abs() < 0.01);

        analyzer.reset();
        assert_eq!(analyzer.spectrum_len, 0);
        assert_eq!(analyzer.spectrum_next, 0);
        assert_eq!(analyzer.fft_buffer.len(), size);
        assert_eq!(analyzer.spectrum_plan.as_ref().unwrap().size, size);
        push_tones(
            &mut analyzer,
            size / 2,
            1_000.0,
            0.5,
            1_000.0,
            0.25,
            [0.0, 0.0],
        );
        assert_eq!(analyzer.take(true).unwrap().spectrum_dbfs, None);
    }
}
