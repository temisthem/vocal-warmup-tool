# Vocal Warmup Tool

A warmup player for singers. Plain HTML/CSS/JS, no build step.

- Pick your voice type once (saved in a cookie) to set your default range.
- Exercises: Pentascale, Arpeggio, Broken Arpeggio, Rossini Scale, plus your own custom patterns (also saved in cookies).
- Each exercise climbs a semitone per round through your range (optionally back down), with an optional starting chord, adjustable tempo, and 1–3 repetitions per key.

Run locally: `python -m http.server` in this folder, then open http://localhost:8000.

## Credits

Piano sound: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm, CC BY 3.0 (see `samples/piano/README.md`).
