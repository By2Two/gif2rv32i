# GIF → RISC-V

Angular app that reads an animated GIF, downsamples it to a 32×18 (16:9) grid and writes the RISC-V assembly that redraws the animation on the simulator's bitmap display.

## About

This came out of implementing the bitmap display feature for [ÆRIS](https://xarc.org/aeris/), a RISC-V simulator. We wanted a way to get animations running on that display, so this tool was built as a quick test: drop in an existing GIF and get back RISC-V assembly that draws it frame by frame.

## Run

```bash
npm install
npm start
```

Opens at http://localhost:4200.

## How to use

1. Drag the GIF into the box on the left.
2. Adjust grid, colors and frames. The display in the middle shows the actual result.
3. Copy the code or download the `.asm` file and run it in the simulator.

Hovering a pixel shows the exact `sw` for that pixel; clicking scrolls the code to that line.

## The generated code

| Register | Use |
|---|---|
| `x5` | framebuffer base (`lui x5, 0xFF000`) |
| `x6` | base + half the buffer, for the large offsets |
| `x7` | color being written |
| `x9` | counter for the wait between frames |

Each pixel is a word `0x00RRGGBB`, address `base + (row * columns + column) * 4`. A `sw`'s immediate offset only reaches 2047, and 32×18 takes up 2304 bytes, hence the second base in `x6`.

Output structure:

```
main:            lui/addi for the bases
render_loop:
  frame_0:       stores grouped by color (one li per color)
  wait_0:        wait loop proportional to the frame duration
  frame_1:       ...
  j render_loop
```

### Options that affect code size

- **Colors**: fewer colors, fewer `li`s and fewer pixels changing between frames.
- **Only redraw pixels that changed**: frame 0 draws everything, the rest only the diff. Usually cuts 80% of the stores in animations with a static background.
- **Max frames / take 1 every N**: the main lever for file size.
- **Wait per hundredth**: multiplier for the delay loop. If the animation runs too fast in the simulator, increase it; if it stalls, decrease it.

The instruction count is an estimate: a `li` with a large value becomes `lui` + `addi` when assembled, counting as two.