// Butterchurn ships no types. Only the surface the visualizer touches is declared.

declare module 'butterchurn' {
  export interface ButterchurnImages {
    samplers: Record<string, WebGLTexture | undefined>;
    bindTexture(texture: WebGLTexture, source: CanvasImageSource, width: number, height: number): void;
  }

  export interface ButterchurnVisualizer {
    gl: WebGL2RenderingContext | null;
    renderer: { image: ButterchurnImages };
    loadPreset(preset: object, blendTime: number): Promise<void>;
    setRendererSize(width: number, height: number): void;
    render(options?: {
      audioLevels?: { timeByteArray: Uint8Array; timeByteArrayL: Uint8Array; timeByteArrayR: Uint8Array };
    }): void;
    loseGLContext(): void;
  }

  interface ButterchurnStatic {
    // The audio context is only used to read analysers; `render({ audioLevels })` never touches it.
    createVisualizer(
      context: null,
      canvas: HTMLCanvasElement,
      options: { width: number; height: number; pixelRatio: number; textureRatio: number; onlyUseWASM: boolean },
    ): ButterchurnVisualizer;
  }

  const butterchurn: ButterchurnStatic;
  export default butterchurn;
}

declare module 'butterchurn-presets/dist/base.js' {
  const presets: Record<string, object> | { default: Record<string, object> };
  export default presets;
}

declare module 'butterchurn-presets/dist/extra.js' {
  const presets: Record<string, object> | { default: Record<string, object> };
  export default presets;
}
