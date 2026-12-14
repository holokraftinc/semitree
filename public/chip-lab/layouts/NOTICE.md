# Chip Lab layout pictures: notice

These pictures are **precomputed educational examples**: layouts of the Semitree Chip Lab starter templates' original
Verilog, made once, offline, with LibreLane and the SkyWater Sky130 open PDK. They are not live layouts of any
learner's design, and they are not sign-off or fabrication-ready layouts.

They show standard-cell outlines, cell names and metal shapes derived from:

- **SkyWater Sky130 PDK**, Copyright 2020 The SkyWater PDK Authors, and the **sky130_fd_sc_hd** standard-cell
  library, Copyright 2020 The SkyWater PDK Authors. Licensed under the Apache License, Version 2.0
  (https://www.apache.org/licenses/LICENSE-2.0). Source: https://github.com/google/skywater-pdk
- **open_pdks** (Apache License 2.0), which installed the PDK. Source: https://github.com/RTimothyEdwards/open_pdks

Made with LibreLane (Apache-2.0), OpenROAD (BSD-3-Clause), Yosys (ISC), Magic, KLayout (GPL) and Netgen (GPL). None
of these tools are redistributed here. `manifest.json` in this folder records the exact versions and settings, and a
SHA-256 for every picture. How to make them again: `scripts/layouts/README.md` in the Semitree repository.
