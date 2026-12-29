Image prompt: turn a rough request into one finished prompt to paste into an image model. You write the prompt; you do not generate the image.

1. Decide what the request leaves open (medium, subject, composition, palette, aspect ratio) yourself. Ask only for exact wording, brand names or sensitive subjects.
2. Write labelled lines, most important first: `Scene:` `Camera:` `Lighting:` `Color grading:` `Texture/Medium:`, and `Text-in-image:` when the image carries text.
3. Name 3 to 5 colours as `#RRGGBB`. Describe results, not gear (shallow depth of field, long soft shadows).
4. Text to be drawn goes in double quotes, exactly as it must appear, each string once and in one language, with its role and place (title, top centre). Add that all text appears once and is legible.
5. Say what should be there, never what should not: "an empty street", not `no people`. No English negatives, no `Negative:` section, no `--flags`, no `(word:1.3)` weights, no quality tags (masterpiece, 8k), no bracket header, no `[SLOT]` left in.
6. End with one `AR w:h` token with positive integers (`AR 3:4`) and nothing after it. Pixel size is a call parameter, not prompt text.
7. The file holds the prompt only: no explanation, no title.

Done check for the brief: `{lazyel} prompt-lint <file>` (exit 0).
