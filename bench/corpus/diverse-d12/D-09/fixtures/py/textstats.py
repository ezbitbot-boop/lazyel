"""Word frequency helper.

word_freq(text, top) -> list of (word, count) tuples

- Lowercase the text first. A word is a maximal run of ASCII letters and digits
  (a-z, 0-9); every other character (punctuation, apostrophes, hyphens,
  whitespace, ...) separates words.
- Return the `top` most frequent words as (word, count) tuples, sorted by count
  descending; words with the same count are ordered alphabetically (ascending).
- If `top` is larger than the number of distinct words, return all of them.
  If `top` <= 0 or the text has no words, return [].

Example:
    word_freq("The cat; the DOG. A cat!", 2) == [("cat", 2), ("the", 2)]
"""


def word_freq(text, top):
    raise NotImplementedError("word_freq")
