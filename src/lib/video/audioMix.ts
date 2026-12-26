/** The voice is a single take; pad its tail so the end-card SFX are retained.
 * Split the signal before sidechain compression (one output label cannot feed
 * two filters), and set a common format for FFmpeg's sidechaincompress. */
export function voiceSfxFilterGraph(): string {
  return [
    '[0:a]aresample=44100,volume=1.9,alimiter=limit=0.95:level=0,aformat=sample_fmts=fltp:channel_layouts=mono,apad,asplit=2[vomix][vokey]',
    '[1:a]aresample=44100,volume=0.30,aformat=sample_fmts=fltp:channel_layouts=mono[mu]',
    '[mu][vokey]sidechaincompress=threshold=0.06:ratio=10:attack=25:release=350[mud]',
    '[vomix][mud]amix=inputs=2:duration=first:dropout_transition=3[aout]',
  ].join(';');
}
