/** Only the spoken copy changes; on-screen brand text and links remain intact. */
export function geminiSpeechText(text: string): string {
  // Gemini sometimes reads the Italian spelling as "Machetten" in Hinglish.
  // Devanagari phonetics anchor the intended Indian pronunciation while the
  // rest of the Hinglish script and Aoede's expressive delivery stay unchanged.
  return text.replace(/\bMachiavelli\b/gi, 'माकियावेली');
}
