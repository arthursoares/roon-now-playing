<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { getAlbumId } from '@roon-screen-cover/shared';
import type { RecentAlbum, Track, Zone } from '@roon-screen-cover/shared';
import { useWebSocket } from '../composables/useWebSocket';
import { useNowPlaying } from '../composables/useNowPlaying';
import sampleArtwork from '../../../../assets/artwork_radiohead-in_rainbows.jpg';

interface QueueItem {
  id?: string;
  title: string;
  artist: string;
  album: string;
  duration?: string;
  artwork_key?: string | null;
}

const { state: wsState, subscribeToZone } = useWebSocket({ registerClient: false });
const { progress: liveProgress, currentTimeFormatted, durationFormatted } = useNowPlaying(() => wsState.value.nowPlaying);
const sampleMode = ref(false);
const selectedZoneId = ref<string | null>(null);
const selectedRatingTarget = ref<'track' | 'album'>('track');
const favorite = ref(false);
const trackRating = ref(4);
const albumRating = ref(5);
const trackTags = ref(['Late night', 'Headphones']);
const albumTags = ref(['Reference', 'Art rock']);
const newTag = ref('');
const failedArtwork = ref(new Set<string>());

const sampleTrack: Track = {
  title: 'Weird Fishes / Arpeggi', artist: 'Radiohead', album: 'In Rainbows',
  duration_seconds: 318, artwork_key: null,
};
const sampleHistory: RecentAlbum[] = [
  { id: 'horizon', artist: 'Ezra North', album: 'A Wider Horizon', artwork_key: null, last_played_at: 4 },
  { id: 'still-light', artist: 'Iona Grey', album: 'Still Light', artwork_key: null, last_played_at: 3 },
  { id: 'soft-focus', artist: 'Soft Focus', album: 'Peripheral Vision', artwork_key: null, last_played_at: 2 },
  { id: 'tidal', artist: 'Juniper Coil', album: 'Tidal Forms', artwork_key: null, last_played_at: 1 },
];
const sampleQueue: QueueItem[] = [
  { id: 'q1', title: 'All I Need', artist: 'Radiohead', album: 'In Rainbows', duration: '3:49' },
  { id: 'q2', title: 'Open Water', artist: 'Iona Grey', album: 'Still Light', duration: '6:02' },
  { id: 'q3', title: 'Northbound', artist: 'Ezra North', album: 'A Wider Horizon', duration: '3:47' },
  { id: 'q4', title: 'Soft Geometry', artist: 'Juniper Coil', album: 'Tidal Forms', duration: '5:11' },
];

const selectedZone = computed<Zone | null>(() => wsState.value.zones.find((z) => z.id === selectedZoneId.value) ?? null);
const liveTrack = computed(() => wsState.value.nowPlaying?.track ?? null);
const visibleTrack = computed(() => sampleMode.value ? sampleTrack : liveTrack.value);
const visibleAlbumId = computed(() => {
  const track = visibleTrack.value;
  return track ? getAlbumId(track.artist, track.album) : null;
});
const selectedPreviewTitle = computed(() => selectedRatingTarget.value === 'track'
  ? visibleTrack.value?.title
  : visibleTrack.value?.album);
const activeRating = computed(() => selectedRatingTarget.value === 'track' ? trackRating.value : albumRating.value);
const activeTags = computed(() => selectedRatingTarget.value === 'track' ? trackTags.value : albumTags.value);
const nowPlayingArtwork = computed(() => sampleMode.value ? sampleArtwork : artworkUrl(visibleTrack.value?.artwork_key));
const progressPercent = computed(() => sampleMode.value ? 42 : liveProgress.value);
const elapsedLabel = computed(() => sampleMode.value ? '2:17' : currentTimeFormatted.value);
const durationLabel = computed(() => sampleMode.value ? '5:18' : durationFormatted.value);
const favoriteAlbum = computed(() => visibleTrack.value?.album ?? 'No album playing');
const favoriteArtist = computed(() => visibleTrack.value?.artist ?? selectedZone.value?.display_name ?? 'Live zone');
const connectionLabel = computed(() => {
  if (!wsState.value.connected) return 'Connecting';
  if (!wsState.value.roonEnabled) return 'Roon disabled';
  return wsState.value.roonConnected ? 'Roon connected' : 'Waiting for Roon';
});

watch(() => wsState.value.zones, (zones) => {
  if (!zones.length || (selectedZoneId.value && zones.some((z) => z.id === selectedZoneId.value))) return;
  selectZone(zones[0]);
}, { immediate: true });

watch([sampleMode, visibleAlbumId], () => {
  favorite.value = false;
  albumRating.value = 5;
  albumTags.value = ['Reference', 'Art rock'];
});

watch([sampleMode, visibleAlbumId, () => visibleTrack.value?.title], () => {
  trackRating.value = 4;
  trackTags.value = ['Late night', 'Headphones'];
  newTag.value = '';
});

watch(selectedRatingTarget, () => { newTag.value = ''; });

function selectZone(zone: Zone | undefined): void {
  if (!zone) return;
  selectedZoneId.value = zone.id;
  subscribeToZone(zone.id, zone.display_name);
}
function artworkUrl(key: string | null | undefined): string | null {
  return key && !failedArtwork.value.has(key) ? `/api/artwork/${encodeURIComponent(key)}` : null;
}
function markArtworkFailed(key: string | null | undefined): void {
  if (key) failedArtwork.value = new Set(failedArtwork.value).add(key);
}
function initials(value: string | undefined): string {
  return value ? value.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() : 'NP';
}
function setRating(value: number): void {
  if (selectedRatingTarget.value === 'track') trackRating.value = value;
  else albumRating.value = value;
}
function addTag(): void {
  const value = newTag.value.trim();
  if (!value || activeTags.value.includes(value)) return;
  if (selectedRatingTarget.value === 'track') trackTags.value = [...trackTags.value, value];
  else albumTags.value = [...albumTags.value, value];
  newTag.value = '';
}
function removeTag(tag: string): void {
  if (selectedRatingTarget.value === 'track') trackTags.value = trackTags.value.filter((value) => value !== tag);
  else albumTags.value = albumTags.value.filter((value) => value !== tag);
}
</script>

<template>
  <div class="preview-shell">
    <header class="topbar">
      <a class="brand" href="/" aria-label="Now Playing home">
        <span class="brand-mark" aria-hidden="true"><i></i></span>
        <span>Now Playing <small>Lab</small></span>
      </a>
      <div class="topbar-actions">
        <span class="connection" :class="{ online: wsState.roonConnected }"><i></i>{{ connectionLabel }}</span>
        <label class="zone-control">
          <span>Zone</span>
          <select :value="selectedZoneId ?? ''" :disabled="!wsState.zones.length" aria-label="Listening zone"
            @change="selectZone(wsState.zones.find((zone) => zone.id === ($event.target as HTMLSelectElement).value))">
            <option v-if="!wsState.zones.length" value="">No zones found</option>
            <option v-for="zone in wsState.zones" :key="zone.id" :value="zone.id">{{ zone.display_name }}</option>
          </select>
        </label>
        <div class="mode-switch" role="group" aria-label="Preview data mode">
          <button :class="{ active: sampleMode }" :aria-pressed="sampleMode" aria-label="Use sample data" @click="sampleMode = true">Sample</button>
          <button :class="{ active: !sampleMode }" :aria-pressed="!sampleMode" aria-label="Use live Roon data" @click="sampleMode = false">Live</button>
        </div>
      </div>
    </header>

    <main class="dashboard">
      <section class="now-card surface">
        <div class="artwork hero-artwork">
          <img v-if="nowPlayingArtwork" :src="nowPlayingArtwork" :alt="`${visibleTrack?.album ?? 'Current album'} cover`"
            @error="markArtworkFailed(visibleTrack?.artwork_key)" />
          <div v-else class="cover-fallback tone-hero" aria-hidden="true"><span>{{ initials(visibleTrack?.album) }}</span></div>
          <span v-if="sampleMode" class="demo-ribbon">Demo metadata</span>
        </div>

        <div class="now-content">
          <div class="eyebrow-row">
            <span class="eyebrow"><i class="playing-dot"></i>Now playing</span>
            <span v-if="selectedZone" class="zone-name">{{ selectedZone.display_name }}</span>
          </div>
          <template v-if="visibleTrack">
            <h1>{{ visibleTrack.title }}</h1><p class="artist">{{ visibleTrack.artist }}</p><p class="album">{{ visibleTrack.album }}</p>
          </template>
          <div v-else class="waiting-copy">
            <h1>Waiting for music</h1>
            <p>Start playback in {{ selectedZone?.display_name ?? 'a Roon zone' }} to see live metadata and artwork.</p>
          </div>
          <div class="progress-block" aria-label="Playback progress">
            <div class="progress-track"><i :style="{ width: `${progressPercent}%` }"></i></div>
            <div class="progress-times"><span>{{ elapsedLabel }}</span><span>{{ durationLabel }}</span></div>
          </div>

          <div class="metadata-editor">
            <template v-if="visibleTrack">
            <div class="editor-heading">
              <div class="target-tabs" role="group" aria-label="Rating and tag target">
                <button :aria-pressed="selectedRatingTarget === 'track'" :class="{ active: selectedRatingTarget === 'track' }" @click="selectedRatingTarget = 'track'">Track</button>
                <button :aria-pressed="selectedRatingTarget === 'album'" :class="{ active: selectedRatingTarget === 'album' }" @click="selectedRatingTarget = 'album'">Album</button>
              </div>
              <span class="demo-label">Demo · local only</span>
            </div>
            <p class="editor-subject">Editing {{ selectedRatingTarget }} · {{ selectedPreviewTitle }}</p>
            <div class="rating-row">
              <span class="field-label">Rating</span>
              <div class="stars" :aria-label="`${selectedRatingTarget} rating: ${activeRating} of 5`">
                <button v-for="star in 5" :key="star" :class="{ filled: star <= activeRating }" :aria-label="`Rate ${selectedRatingTarget} ${star} of 5`" @click="setRating(star)">★</button>
              </div>
            </div>
            <div class="tags-row">
              <span class="field-label">Tags</span>
              <div class="tag-list">
                <button v-for="tag in activeTags" :key="tag" class="tag" :aria-label="`Remove ${selectedRatingTarget} tag ${tag}`" @click="removeTag(tag)">{{ tag }} <span aria-hidden="true">×</span></button>
                <form class="add-tag" @submit.prevent="addTag"><input v-model="newTag" :aria-label="`New ${selectedRatingTarget} tag`" placeholder="Add tag" /><button type="submit" :aria-label="`Add ${selectedRatingTarget} tag`">+</button></form>
              </div>
            </div>
            </template>
            <p v-else class="editor-empty">Ratings and tags will appear when a live track is available.</p>
          </div>
        </div>
      </section>

      <aside class="queue-card surface">
        <div class="section-heading"><h2>Up Next</h2><span class="demo-label">Demo queue</span></div>
        <ol class="queue-list">
          <li v-for="(item, index) in sampleQueue" :key="item.id ?? `${item.title}-${index}`">
            <div class="queue-item">
              <span class="queue-index">{{ String(index + 1).padStart(2, '0') }}</span>
              <span class="mini-cover" :class="`tone-${(index % 4) + 1}`">
                <img v-if="artworkUrl(item.artwork_key)" :src="artworkUrl(item.artwork_key)!" :alt="`${item.album} cover`" @error="markArtworkFailed(item.artwork_key)" />
                <span v-else>{{ initials(item.album) }}</span>
              </span>
              <span class="queue-copy"><strong>{{ item.title }}</strong><span>{{ item.artist }}</span></span>
              <time>{{ item.duration ?? '—:—' }}</time>
            </div>
          </li>
        </ol>
        <p class="queue-note">Queue rows are illustrative and never write to Core.</p>
      </aside>

      <section class="history-card surface">
        <div class="section-heading"><h2>Recently Played</h2><span class="demo-label">Demo profile</span></div>
        <div class="album-strip">
          <article v-for="(album, index) in sampleHistory" :key="album.id" class="album-item">
            <span class="album-cover" :class="`tone-${(index % 4) + 1}`">
              <img v-if="artworkUrl(album.artwork_key)" :src="artworkUrl(album.artwork_key)!" :alt="`${album.album} cover`" @error="markArtworkFailed(album.artwork_key)" />
              <span v-else>{{ initials(album.album) }}</span>
            </span><strong>{{ album.album }}</strong><span>{{ album.artist }}</span>
          </article>
        </div>
      </section>

      <section class="favorite-card surface" :class="{ selected: favorite }">
        <div class="favorite-art tone-favorite">
          <img v-if="nowPlayingArtwork" :src="nowPlayingArtwork" :alt="`${favoriteAlbum} cover`" @error="markArtworkFailed(visibleTrack?.artwork_key)" />
          <span v-else>{{ initials(favoriteAlbum) }}</span>
          <button class="heart-button" :class="{ active: favorite }" :disabled="!visibleTrack" :aria-label="favorite ? `Remove demo favorite ${favoriteAlbum}` : `Add demo favorite ${favoriteAlbum}`" :aria-pressed="favorite" @click="favorite = !favorite">{{ favorite ? '♥' : '♡' }}</button>
        </div>
        <div class="favorite-copy">
          <div class="favorite-heading"><h2>Favorite Album</h2><span class="demo-label">Demo favorite</span></div>
          <h3>{{ favoriteAlbum }}</h3><p>{{ favoriteArtist }}</p><p class="favorite-note">A local interaction preview. No Roon library data is changed.</p>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.preview-shell {
  --ink: #f5f2ea; --muted: #9c9b96; --line: rgba(255,255,255,.1);
  --surface: rgba(24,25,24,.92); --accent: #d3ff72;
  height: 100%; overflow: auto; color: var(--ink);
  background: radial-gradient(circle at 8% 0%,rgba(116,128,83,.18),transparent 28rem), radial-gradient(circle at 96% 88%,rgba(119,68,51,.14),transparent 32rem), #101110;
  font-family: Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; letter-spacing: -.01em;
}
button,select,input { font: inherit; } button { color: inherit; }
button:focus-visible,select:focus-visible,input:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.topbar { min-height:72px; padding:14px clamp(18px,3vw,48px); border-bottom:1px solid var(--line); display:flex; align-items:center; justify-content:space-between; background:rgba(16,17,16,.82); }
.brand { color:var(--ink); text-decoration:none; display:flex; align-items:center; font-size:15px; font-weight:650; letter-spacing:.01em; }
.brand small { margin-left:6px; color:var(--accent); font-size:10px; text-transform:uppercase; letter-spacing:.18em; vertical-align:2px; }
.brand-mark { width:31px; height:31px; margin-right:11px; border:1px solid rgba(211,255,114,.45); border-radius:50%; display:grid; place-items:center; }
.brand-mark::before,.brand-mark::after,.brand-mark i { content:''; display:block; border-radius:99px; background:var(--accent); }
.brand-mark::before { width:3px; height:7px; transform:translate(-5px,5px); } .brand-mark i { width:3px; height:16px; } .brand-mark::after { width:3px; height:11px; transform:translate(5px,-7px); }
.topbar-actions { display:flex; align-items:center; gap:12px; }
.connection { color:var(--muted); font-size:11px; display:flex; align-items:center; gap:7px; white-space:nowrap; }
.connection i { width:6px; height:6px; border-radius:50%; background:#d09763; box-shadow:0 0 0 4px rgba(208,151,99,.09); }
.connection.online i { background:var(--accent); box-shadow:0 0 0 4px rgba(211,255,114,.09); }
.zone-control { height:34px; border:1px solid var(--line); border-radius:8px; padding:0 8px 0 11px; display:flex; align-items:center; gap:7px; background:rgba(255,255,255,.025); }
.zone-control span { color:#777a74; font-size:10px; text-transform:uppercase; letter-spacing:.12em; }
.zone-control select { min-width:90px; max-width:155px; border:0; color:var(--ink); background:transparent; font-size:12px; }
.zone-control option { background:#1d1e1c; }
.mode-switch { height:34px; padding:3px; display:flex; border-radius:9px; background:#090a09; border:1px solid rgba(255,255,255,.08); }
.mode-switch button { padding:0 12px; border:0; border-radius:6px; color:#777a74; background:transparent; cursor:pointer; font-size:11px; }
.mode-switch button.active { color:#171914; background:var(--accent); font-weight:700; }
.dashboard { max-width:1540px; margin:0 auto; padding:clamp(18px,2.5vw,38px) clamp(18px,3vw,48px) 48px; display:grid; grid-template-columns:minmax(0,1.65fr) minmax(300px,.75fr); gap:16px; }
.surface { border:1px solid var(--line); border-radius:17px; background:var(--surface); overflow:hidden; box-shadow:0 24px 70px rgba(0,0,0,.2); }
.now-card { min-height:430px; padding:clamp(18px,2.2vw,32px); display:grid; grid-template-columns:minmax(230px,.84fr) minmax(320px,1.16fr); gap:clamp(22px,3vw,48px); }
.artwork { position:relative; overflow:hidden; border-radius:11px; background:#242621; }
.artwork img,.mini-cover img,.album-cover img { width:100%; height:100%; display:block; object-fit:cover; }
.hero-artwork { min-height:350px; }
.cover-fallback,.mini-cover,.album-cover,.favorite-art { display:grid; place-items:center; overflow:hidden; position:relative; }
.cover-fallback::before,.mini-cover::before,.album-cover::before,.favorite-art::before { content:''; position:absolute; width:72%; height:72%; border-radius:50%; border:1px solid rgba(255,255,255,.13); box-shadow:inset 0 0 0 16px rgba(0,0,0,.08),inset 0 0 0 17px rgba(255,255,255,.06); }
.cover-fallback span,.mini-cover span,.album-cover span,.favorite-art>span { position:relative; z-index:1; font-family:Georgia,serif; font-style:italic; letter-spacing:-.08em; }
.cover-fallback span { font-size:clamp(58px,6vw,104px); color:rgba(255,255,255,.9); }
.tone-hero { width:100%; height:100%; background:linear-gradient(145deg,#98614c,#472c37 54%,#151b21); }
.tone-1 { background:linear-gradient(145deg,#859076,#303f36); } .tone-2 { background:linear-gradient(145deg,#b37b5f,#4b2e2f); }
.tone-3 { background:linear-gradient(145deg,#607f8e,#27343f); } .tone-4 { background:linear-gradient(145deg,#98845f,#48402f); } .tone-favorite { background:linear-gradient(145deg,#8b6a48,#372c25); }
.demo-ribbon { position:absolute; left:12px; bottom:12px; padding:6px 9px; border-radius:5px; background:rgba(13,14,13,.75); color:#d4d2cb; font-size:10px; text-transform:uppercase; letter-spacing:.13em; }
.now-content { min-width:0; display:flex; flex-direction:column; }
.eyebrow-row { display:flex; align-items:center; justify-content:space-between; gap:16px; }
.eyebrow { color:#b7b7b1; font-size:10px; font-weight:700; letter-spacing:.16em; text-transform:uppercase; }
.playing-dot { width:5px; height:5px; margin-right:7px; display:inline-block; border-radius:50%; background:var(--accent); box-shadow:0 0 8px rgba(211,255,114,.55); }
.zone-name { overflow:hidden; color:#7f817c; font-size:11px; text-overflow:ellipsis; white-space:nowrap; }
.now-content h1 { margin:auto 0 2px; font-family:Georgia,'Times New Roman',serif; font-size:clamp(40px,4.1vw,70px); line-height:.96; font-weight:400; letter-spacing:-.055em; text-wrap:balance; }
.artist { margin-top:15px; font-size:clamp(17px,1.45vw,23px); color:#deddd7; } .album { margin-top:4px; color:var(--muted); font-size:12px; }
.waiting-copy { margin:auto 0; } .waiting-copy h1 { margin-bottom:14px; } .waiting-copy p { max-width:32rem; color:var(--muted); font-size:13px; line-height:1.55; }
.progress-block { margin:30px 0 22px; } .progress-track { height:2px; background:#3a3b38; }
.progress-track i { height:100%; display:block; background:var(--accent); box-shadow:0 0 7px rgba(211,255,114,.3); }
.progress-times { margin-top:7px; display:flex; justify-content:space-between; color:#858782; font-size:10px; font-variant-numeric:tabular-nums; }
.metadata-editor { border-top:1px solid var(--line); padding-top:15px; }
.editor-empty { min-height:82px; display:flex; align-items:center; color:#858782; font-size:11px; line-height:1.5; }
.editor-heading { display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; }
.target-tabs { display:flex; gap:4px; } .target-tabs button { min-height:32px; padding:5px 11px; border:0; border-radius:5px; background:transparent; color:#8d8f8a; cursor:pointer; font-size:11px; }
.target-tabs button.active { background:rgba(255,255,255,.08); color:var(--ink); }
.demo-label,.live-label { display:inline-flex; align-items:center; width:max-content; padding:5px 8px; border:1px solid rgba(211,255,114,.16); border-radius:5px; color:#b2bd94; background:rgba(211,255,114,.035); font-size:9px; font-weight:700; letter-spacing:.1em; text-transform:uppercase; white-space:nowrap; }
.live-label { color:#b7d7ae; border-color:rgba(147,201,133,.18); }
.editor-subject { margin:-3px 0 7px; color:#7e807b; font-size:10px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.rating-row,.tags-row { min-height:34px; display:grid; grid-template-columns:52px 1fr; align-items:center; }
.field-label { color:#7b7d78; font-size:10px; text-transform:uppercase; letter-spacing:.1em; }
.stars { display:flex; gap:1px; } .stars button { width:30px; height:30px; border:0; padding:0; color:#4a4b47; background:transparent; cursor:pointer; font-size:17px; line-height:1; } .stars button.filled { color:var(--accent); }
.tag-list { display:flex; gap:5px; align-items:center; flex-wrap:wrap; } .tag { min-height:28px; border:1px solid rgba(255,255,255,.09); border-radius:99px; padding:4px 9px; color:#c1c1bb; background:rgba(255,255,255,.035); cursor:pointer; font-size:10px; } .tag span { margin-left:3px; color:#777974; }
.add-tag { display:flex; height:28px; border-bottom:1px solid rgba(255,255,255,.12); } .add-tag input { width:58px; border:0; background:transparent; color:var(--ink); font-size:10px; } .add-tag button { width:28px; border:0; background:transparent; color:var(--accent); cursor:pointer; }
.queue-card { padding:24px; } .section-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
.section-heading h2 { margin-top:7px; font-family:Georgia,'Times New Roman',serif; font-size:22px; line-height:1.05; font-weight:400; letter-spacing:-.035em; }
.queue-list { list-style:none; margin-top:24px; } .queue-list li { border-bottom:1px solid rgba(255,255,255,.065); }
.queue-item { width:100%; min-height:74px; padding:10px 0; display:grid; grid-template-columns:22px 47px minmax(0,1fr) auto; align-items:center; gap:11px; text-align:left; }
.queue-index,.queue-list time { color:#777975; font-size:10px; font-variant-numeric:tabular-nums; }
.mini-cover { width:47px; height:47px; border-radius:5px; } .mini-cover span { font-size:16px; color:rgba(255,255,255,.8); }
.queue-copy { min-width:0; display:flex; flex-direction:column; gap:4px; } .queue-copy strong { overflow:hidden; font-size:12px; font-weight:550; text-overflow:ellipsis; white-space:nowrap; } .queue-copy span { overflow:hidden; color:#969893; font-size:10px; text-overflow:ellipsis; white-space:nowrap; }
.inspection-note { margin:15px 0 0 33px; color:#838580; font-size:10px; } .inspection-note strong { color:#b6b7b1; font-weight:550; }
.queue-note { margin:12px 0 0 33px; color:#82847f; font-size:10px; line-height:1.55; }
.history-card { padding:24px; } .album-strip { margin-top:19px; display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:14px; }
.album-item { min-width:0; text-align:left; }
.album-cover { width:100%; aspect-ratio:1; margin-bottom:9px; border-radius:7px; } .album-cover span { font-size:clamp(18px,2vw,34px); color:rgba(255,255,255,.82); }
.album-item>strong,.album-item>span:last-child { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.album-item>strong { font-size:11px; font-weight:550; } .album-item>span:last-child { margin-top:3px; color:#878984; font-size:10px; }
.empty-state { min-height:120px; display:grid; place-items:center; color:#737570; font-size:11px; }
.favorite-card { min-height:180px; padding:18px; display:grid; grid-template-columns:142px minmax(0,1fr); gap:20px; }
.favorite-art { align-self:center; aspect-ratio:1; border-radius:8px; } .favorite-art>span { font-size:37px; color:rgba(255,255,255,.84); }
.heart-button { position:absolute; right:9px; top:9px; z-index:2; width:29px; height:29px; border:1px solid rgba(255,255,255,.15); border-radius:50%; color:#d9d7d0; background:rgba(14,15,14,.62); cursor:pointer; } .heart-button.active { color:var(--accent); }
.heart-button:disabled { color:#747570; cursor:not-allowed; opacity:.65; }
.favorite-art img { width:100%; height:100%; object-fit:cover; }
.favorite-copy { display:flex; flex-direction:column; justify-content:center; min-width:0; } .favorite-heading { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; }
.favorite-heading h2 { color:#b7b7b1; font-size:10px; font-family:inherit; font-weight:700; letter-spacing:.14em; text-transform:uppercase; }
.favorite-copy h3 { margin-top:17px; font-family:Georgia,'Times New Roman',serif; font-size:30px; font-weight:400; letter-spacing:-.04em; } .favorite-copy>p { margin-top:4px; color:#a9aaa5; font-size:11px; }
.favorite-copy .favorite-note { margin-top:18px; max-width:24rem; color:#7f817c; font-size:10px; line-height:1.5; }
@media (max-width:1050px) {
  .dashboard { grid-template-columns:minmax(0,1fr) 300px; } .now-card { grid-template-columns:minmax(210px,.78fr) minmax(300px,1.22fr); gap:24px; } .hero-artwork { min-height:330px; }
  .favorite-card { grid-template-columns:110px minmax(0,1fr); } .favorite-art { min-height:110px; }
}
@media (max-width:1000px) {
  .topbar { align-items:flex-start; gap:14px; } .topbar-actions { flex-wrap:wrap; justify-content:flex-end; } .connection { display:none; }
  .dashboard { grid-template-columns:1fr; } .now-card { grid-template-columns:minmax(210px,.8fr) minmax(280px,1.2fr); } .queue-card { grid-row:auto; order:4; } .history-card { order:2; } .favorite-card { order:3; }
}
@media (max-width:620px) {
  .topbar { padding:12px 15px; } .brand>span:last-child { display:none; } .topbar-actions { gap:7px; } .zone-control span { display:none; } .zone-control select { min-width:76px; max-width:105px; } .mode-switch button { padding:0 9px; }
  .dashboard { padding:14px 14px 30px; } .now-card { display:block; padding:15px; } .hero-artwork { min-height:0; aspect-ratio:1; } .now-content { padding:22px 3px 4px; } .now-content h1 { margin-top:34px; font-size:42px; }
  .favorite-card { grid-template-columns:100px minmax(0,1fr); gap:14px; } .favorite-art { min-height:100px; } .favorite-copy h2 { margin-top:10px; font-size:24px; } .favorite-copy .favorite-note { margin-top:10px; }
  .album-strip { grid-template-columns:repeat(2,minmax(0,1fr)); row-gap:18px; }
}
</style>
