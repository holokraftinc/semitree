# External beta of Chip Lab for Mac

A plan for the first people outside Semitree who use the app. It starts when there is a signed and notarized beta
([CHIP_LAB_MAC_RELEASE.md](CHIP_LAB_MAC_RELEASE.md)); nobody is asked to install an unsigned build. **No outside tester has used the app yet.**

## Who, and how long

- **8 to 12 people** who write Verilog or SystemVerilog at work, in research or in a final-year project. At least three with Intel Macs, three with
  Apple silicon, three who work in Git every day, and two on the oldest supported macOS (14).
- **Two weeks**, in two rounds: 3 people in the first days, the rest when their blocking problems are fixed.
- One person answers questions within a working day.

## What we ask of them, and what not

> You are trying a beta of Semitree Chip Lab. Keep your own copy or Git repository of anything important, as with any beta.
> **Please don't use confidential or customer designs.** Use the sample designs, public code, or work of your own that you are free to use.
> We never need your source code to look into a problem. Don't send it unless we ask for a small example and you are allowed to share it.
> The app sends us nothing by itself. A report from Help ▸ Report a Problem is a text file that you read first and send only if you want to.

Sample designs are in [mac/samples](mac/samples/README.md): a FIFO that passes, and a UART with a mistake to find.

## Tasks

Each is written as a goal, not as steps: where people look for things is part of what is tested. Note for each **done / done with trouble / not
done**, the minutes, and what was unexpected.

| | Goal | Done when |
| --- | --- | --- |
| 1 | Install the app | It opens from Applications, with no warning about its developer |
| 2 | Sign in with Google | Your name shows in the app |
| 3 | Sign out, and sign in with an email code | The same projects show |
| 4 | Import a project of yours, or the FIFO sample, as a copy | All sources are there, and your folder is unchanged |
| 5 | Open a Git repository you already have, in place | The branch and your uncommitted changes are right |
| 6 | Change some RTL, find a signal in every file, and go to a declaration | |
| 7 | Compile. Then break something and compile again | The message points at the mistake |
| 8 | Run a testbench. With the UART sample: find the mistake and repair it | The result is right |
| 9 | Look at a waveform and measure the time between two edges | |
| 10 | Turn Wi-Fi off, and work for 15 minutes: edit, compile, simulate | Nothing is missing |
| 11 | Still offline, quit, and restart the Mac | Your changes are there |
| 12 | Turn on Sync for one project. Change it on the website, and on the Mac | Both sides have both changes |
| 13 | Offline, change a line on the Mac. Change the same line on the website. Go online | You are asked, nothing is overwritten, and your choice is what you get |
| 14 | Export the project, and open the ZIP somewhere else | It is complete |
| 15 | Update the app when we tell you that a new version is there | It is the new version, with your projects |

## Feedback form

One form for each session. The first four are needed, the rest if they fit.

1. Which Mac, macOS and app version? (Settings, About)
2. Tasks tried, and for each: done, done with trouble, not done
3. What stopped you, or made you doubt that your work is safe?
4. How bad is it: **lost or wrong work / can't go on / found a way around / small**
5. What did you do just before? What did you expect?
6. The report from Help ▸ Report a Problem, if you want to add it
7. Which tool do you use today for this, and what does Chip Lab lack for it?
8. Which language features or messages were missing? (The name of the feature is enough)
9. Would you use it next week for your own work? Why?

## What happens with it

| Kind | Example | Rule |
| --- | --- | --- |
| Lost or wrong work | A file disappears, a simulation gives a wrong value | The beta stops until it is understood |
| Can't go on | Doesn't start, a valid design doesn't compile | Repaired in the next beta |
| A way around | | Before 1.0 if two people have it |
| Small, or a wish | | On the list for after 1.0 |

**The beta has passed when** eight people did tasks 1, 4 to 11 and 14 on their own; five did 12, 13 and 15; no lost or wrong work is unexplained; and
nothing that stops people is open on either kind of Mac.

## Before each version goes out

On one real Mac of each kind, from the disk image that people will get:

1. Download it with Safari, so that macOS treats it as a download. Install and open it. There must be no warning besides "downloaded from the internet".
2. Sign in with Google and with an email code, on the live service.
3. Import, compile, simulate, waveform, quit, open again.
4. Sync a project with the live website, both ways.
5. Wi-Fi off, close the lid for a night, open it, work on, Wi-Fi on.
6. Update from the version before, with a project that has changes waiting to sync.
