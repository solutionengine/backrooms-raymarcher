# The Backrooms, ray marched in WebGPU

An endless maze of yellow hallways and rooms, with dead lamps, flickering lamps and the occasional power failure. Everything is drawn by one WGSL shader. The whole project is a single HTML file with no libraries, no textures and no build step.

**[Play it in your browser](https://solutionengine.github.io/backrooms-raymarcher/)**

![A long corridor lit by a few ceiling lamps](images/corridor.jpg)

| | |
|---|---|
| ![An open floor with a pillar and a red ball sunk into the carpet](images/open-floor.jpg) | ![An open floor where the nearest lamps are dead](images/dark.jpg) |

**Warning:** the page contains flickering light and a low electrical hum. Press F to steady the lights. They start out steady if your system is set to reduce motion.

## Run it

[Play it online](https://solutionengine.github.io/backrooms-raymarcher/), or download [`index.html`](index.html) and open the file; it needs no server. Either way you need a browser with WebGPU, such as a current version of Chrome or Edge.

| Key | Action |
|---|---|
| W A S D | walk |
| Shift | run |
| Mouse | look around |
| F | steady the lights |
| M | mute the hum |
| Esc | stop |

The page lowers its own resolution when the graphics card cannot keep up. On an RTX 3060 it holds 60 frames per second in a 1080p window.

## How it works

The shader in `index.html` is split into numbered, commented sections. It favors clarity over speed.

- **Shapes.** Signed distance functions for a sphere, a box and a torus, combined with union, subtraction and a smooth minimum. Doorways are boxes subtracted from walls. The smooth minimum makes the carpet creep up around the objects left on it.
- **Endless space.** Space repeats every 4 meters on X and Z, and an integer hash of the cell number decides what each cell contains. Walls are folded around cell corners and objects around the cells themselves. The player's position is stored as a whole cell number plus an offset, so the maze stays exact two billion cells from the start.
- **Light.** One dim directional light with no visible source, plus the ceiling lamps. All of them use diffuse and specular shading, soft shadows (the `k * h / t` method) and ambient occlusion.
- **Flicker.** About half of the lamps are dead and some of the others stutter at random. About every 75 seconds the power fails, and a band of darkness moves through the building at roughly walking speed.
- **Walking.** A small compute shader moves the player and tests for collisions with the same distance function that draws the walls.

To change the mood, edit `KEY_COLOR` (how dark the unlit rooms are) or the `0.50` in `lampPower` (the share of dead lamps).

## Tests

The tests need Node 22 or later and Chrome or Chromium. They run the real shader on Chromium's software renderer, so no graphics card is required.

```
CHROME=/path/to/chrome node tests/checks.mjs     # shapes, ray steps, maze, collisions, lamps
CHROME=/path/to/chrome node tests/controls.mjs   # keys, mouse, sound, window sizes, GPU loss
```

`tests/shots.mjs` saves pictures of any place and moment. It made the images above.

## Credits

- Distance functions, operators and soft shadows follow the articles by [Inigo Quilez](https://iquilezles.org/articles/).
- The hash is PCG3D from Mark Jarzynski and Marc Olano, [Hash Functions for GPU Rendering](https://jcgt.org/published/0009/03/02/), JCGT 2020.
- The setting is the Backrooms, an internet legend that began on 4chan in 2019.

## License

[MIT](LICENSE)
