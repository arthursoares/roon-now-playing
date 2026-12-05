import type { InjectionKey, Ref } from 'vue';
import type { LibraryDetails, PreviousTrack, QueueTrack } from '@roon-screen-cover/shared';

export interface PlaybackContext {
  /** null means unavailable; an empty list means no upcoming tracks. */
  upNext: Readonly<Ref<readonly QueueTrack[] | null>>;
  previous: Readonly<Ref<PreviousTrack | null>>;
  library: Readonly<Ref<LibraryDetails | null>>;
}

/** Source-provided playback context available to every display layout. */
export const PLAYBACK_CONTEXT: InjectionKey<PlaybackContext> = Symbol('playback-context');
