# Quick start for RTL developers

From a download to your first waveform in about ten minutes. You need a Mac with macOS 14 or later and your own Verilog or SystemVerilog sources, or one of the app's templates.

1. **Install.** Open the disk image for your Mac (Apple Silicon or Intel), drag **Semitree Chip Lab** onto **Applications**, and open it from there.
2. **Sign in, or don't.** Editing, compiling and simulating need no account and no internet. An account adds sync with the Chip Lab website. To sign in, choose **Semitree Chip Lab ▸ Semitree Account…**.
3. **Bring in your project.** **File ▸ Import Folder…** makes a copy and leaves your folder alone. **File ▸ Open Folder in Place…** works directly on the files you have, with your own editor and Git beside it.
4. **Check the roles.** Choose the top module and the include folders under **View ▸ Project Settings**. Files that contain a testbench are found by themselves; correct one in the file tree if it is wrong.
5. **Compile** with **⌘B**. Click a message to go to its line, or press **F8** for the next one.
6. **Simulate** with **⌘Return**. A testbench that calls `$dumpfile` and `$dumpvars` gets its waveform.
7. **Find things.** **⌘P** opens any file or project, `alu.sv:42` goes to a line, and **⇧⌘F** searches the whole project.
8. **See what ran.** **⌘4** lists every compile, simulation and synthesis with the exact sources and engine it used.

Two things to know before you start:

- The simulator covers Verilog and the design part of SystemVerilog. It has no UVM, concurrent assertions, coverage groups or constrained random. [What works](#what-works-in-verilog-and-systemverilog) has the list.
- Results stay on your Mac. Your sources go to your account only for projects where you turn Sync on.
