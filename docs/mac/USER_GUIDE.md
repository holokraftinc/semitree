# Semitree Chip Lab for macOS

A workspace for Verilog and SystemVerilog design on your Mac: edit, compile, simulate, look at waveforms, and keep projects in Git and in your Semitree account. Everything except sign-in, sync, Git servers and updates works without the internet.

## Installing

| You need | |
| --- | --- |
| macOS | 14 (Sonoma) or later |
| Mac | Apple Silicon (M1 or later) or Intel. Each has its own download |
| Free space | 1 GB, and more for large waveforms |
| Memory | 8 GB |
| Anything else | Nothing. No Xcode, Homebrew, Git, Python or compiler |

1. Open the disk image (`.dmg`) for your Mac. Apple menu ▸ About This Mac says which chip you have.
2. Drag **Semitree Chip Lab** onto the **Applications** folder beside it.
3. Eject the disk image and open the app from Applications. Don't work from the disk image: updates can't be installed there.

macOS checks the app the first time it is opened. If it says the app is from an unidentified developer or can't be checked, you have a test build that isn't notarized. Ask the person who sent it to you, and don't turn off your Mac's protection for it.

## Signing in

You can use the app without an account. Signing in adds your Semitree projects and sync with the website. It is the same account.

- Choose **Semitree Chip Lab ▸ Semitree Account…**.
- **Google**: your own browser opens, you choose the account there, and the app comes back by itself. The app never sees your Google password.
- **Email**: type your address, then the code that is sent to it.

Your session is kept in the Mac's Keychain. Each account has its own projects on this Mac, and projects made without an account stay apart until you move them in, under **Settings**.

**Signing out** removes the session. Projects on this Mac stay where they are and show again when you sign in to the same account.

## Creating a project

Choose **File ▸ New Project…** (**⌘N**), give it a name, and choose Verilog or SystemVerilog. Start empty or from a template.

Use the **＋** buttons above the file tree for new files and folders. A project can hold 1,000 files and 10 MB of source.

## Importing a project

| | Import Folder… | Open Folder in Place… |
| --- | --- | --- |
| Your folder | Is copied, and never changed | Is what you edit |
| Other editors and Git | Don't see your changes | See every save |
| Good for | Trying the app, sharing through sync | Daily work in an existing repository |

- A **ZIP** comes in with **File ▸ Import ZIP…**. Single `.v`, `.sv`, `.vh` and `.svh` files open with **⌘O**.
- You can also drag folders, ZIPs and files from Finder onto the window.
- Before a copy is made you see what will come in and what is left out, such as binary files and build output.
- If something outside the app changes a file that is open in place, the app takes the change. If you had unsaved work in the same file, it asks.

Under **View ▸ Project Settings** set the top module, include folders and macros.

## Editing RTL

Changes are saved by themselves a moment after you stop typing, and with **⌘S**. The mark beside the project's name says whether everything is saved. Versions you can go back to are under **Versions**.

| Keys | |
| --- | --- |
| ⌘P | Quick Open: a file, a project, or `alu.sv:42` |
| ⇧⌘F | Search the whole project |
| ⌘F, ⌥⌘F | Find, find and replace in this file |
| ⌘L | Go to a line |
| F12, ⇧F12 | Go to the declaration, find uses |
| F8 | Next problem |
| ⌃Space | Suggestions |
| ⌘/ | Comment or uncomment |
| ⌘D, ⌥-click | More cursors |
| ⇧⌘], ⇧⌘[ | Next, previous file |
| ⌘W, ⇧⌘W | Close the file, close the window |

Click the small triangle beside a `module` or `begin` to fold it. The font, its size, tab width, and whether to indent with spaces or tabs are in the editor's settings.

## Compiling

**Run ▸ Compile** (**⌘B**) reads the sources, checks them, and builds the design from its top module. Messages name the file and line, in the compiler's words and in plain ones.

### What works in Verilog and SystemVerilog

Chip Lab handles Verilog (IEEE 1364-2005) and the part of SystemVerilog (IEEE 1800-2012) used for design code. It is not a complete SystemVerilog implementation.

| Works | Works with limits | Doesn't work |
| --- | --- | --- |
| Modules, parameters, generate, functions, tasks, memories, macros and includes | `always_comb` and `always_ff`: not every rule of the standard is checked | Unpacked structures and unions |
| `logic`, enumerations, packed structures, packages, typedef | `unique` and `priority`: accepted, not checked | `inside`, streaming operators |
| Interfaces and modports, unpacked arrays, type parameters | Assignment patterns: values in order only | UVM, classes with virtual methods, `randomize()` and constraints |
| Immediate assertions | | Concurrent assertions, covergroups, clocking blocks, `bind` |

The app names a feature it doesn't support, with its line, rather than giving a wrong answer. VHDL can be edited on the website but not run.

## Simulating

1. Write or open a testbench. **Simulation Studio** (**⌘2**) can write a first one for your top module.
2. Choose **Run ▸ Simulate** (**⌘Return**).
3. The log shows what `$display` prints. **Stop** ends a run at once.

A run is **passed** or **failed** when your testbench says so, with `$error`, `$fatal`, or a line that says PASS or FAIL. A run that merely ends is called finished, not passed.

A run is stopped when it goes over the time, memory or output limit, and the app says which one. A simulation gets 15 seconds, and 1 ms of simulated time with a precision of 1 ps. For a longer testbench, choose more in Simulation Studio, up to 30 minutes and 1 s. There are no delays from a cell library (SDF), and no VPI or DPI.

## Synthesis

Synthesis turns a small design into gates, with a diagram that leads back to your lines. It is in the **Simple view** of a project, for designs of the size that view supports. It is meant for looking at what your RTL becomes, not for timing or tape-out.

## Waveforms

Put this in the testbench, and the waveform opens with the run:

```
initial begin
  $dumpfile("waves.vcd");
  $dumpvars(0, my_testbench);
end
```

Add signals from the tree, zoom with **＋** and **−**, and place cursors to measure time. A `.vcd` file in your folder opens from **View ▸ Files and Activity…**. Only VCD is read, not FST or FSDB.

## Runs and results

**View ▸ Runs and Results…** (**⌘4**) lists every compile, simulation and synthesis with its outcome, time, engine version, the revision of the project and the checksum of the exact sources. From there you can open the log or the waveform, get the sources of that run back, or delete what a run left.

What a run makes stays on this Mac. Under **What is kept, and where** you choose for each project:

- how many of the newest waveforms to keep, and
- whether logs, or logs and waveforms up to 8 MB, are sent to your account.

One single run can also be sent by itself. Nothing is ever sent for a project that isn't synced.

## Git

**View ▸ Git…** (**⇧⌘K**) shows the repository in the project's folder: changes, history, branches, commit, merge, fetch, pull and push. Git itself doesn't have to be installed.

- **File ▸ Clone Git Repository…** takes an `https` address.
- For a private repository or to push, make a personal access token on your Git server and give it when asked. It is kept in the Keychain.
- Not supported: SSH addresses, Git LFS, submodules, rebase, stash, and staging part of a file. You can use `git` in Terminal or another client beside the app for those.
- Your `.git` folder is never sent to Semitree.

## Working offline

Compiling, simulating, synthesis, waveforms, search, versions and local Git need no connection. A signed-in account goes on working offline with the projects on this Mac.

**Settings ▸ Working offline** shows whether every part is in place, and **Test the engines** runs designs with known answers.

## Sync

Sync is off until you turn it on for a project, on the **Projects** page. Then its sources and settings are the same in your account, on the website, and on your other Macs. Changes made offline are sent when the connection is back, also after a restart.

The **Sync Centre** (**⌘3**) shows what is waiting, sent or stuck. Never sent: `.git`, caches, build output, waveforms and logs, unless you chose the last two under Runs.

### Conflicts

If the same file was changed on this Mac and somewhere else, nothing is overwritten. The app shows both and you choose: this Mac's, the account's, both as two files, or a merge that you check first. **Resolve Later** leaves both as they are.

## Exporting

**File ▸ Export…** (**⇧⌘E**) saves the project as an ordinary ZIP with its folders, or a single file. A ZIP comes back in with Import ZIP.

## Backup and recovery

- **Your sources** are ordinary files. Copies are in `~/Library/Application Support/in.semitree.chiplab`, and folders opened in place are where you put them. Time Machine covers both.
- **The app's records** (names, versions, runs, what is waiting to sync) are copied once a day and before every update. **Settings ▸ Copy now** makes one at once.
- **After a crash or power cut** the app opens with your work as it was last saved, usually within a second or two of your last key.
- **Damaged records** are set aside, not deleted. The newest good copy takes their place, and projects are found again from their folders. The app never deletes source files because its records can't be read.
- **A full disk**: the app says that it couldn't save and keeps your text in the window. Make space and press **⌘S**.

## Updating

The app looks for a new version once a day when it is online. **Settings ▸ Updates** shows your version and the newest one, and can turn that off. **Semitree Chip Lab ▸ Check for Updates…** looks now.

An update is downloaded when you say so, its signature is checked, and it is installed when you choose **Install and restart**, never while you are working. Your work is saved and the records are copied first.

**By hand**: download the disk image from the Mac page of Chip Lab and drag the app onto Applications again, replacing the old one. Your projects aren't inside the app, so they stay.

**Going back to an older version**: install its disk image the same way. If the newer version had changed the records' format, the app offers the copy made before the update. Your source files are used as they are now.

## Uninstalling

1. Export or sync anything you want to keep.
2. Quit the app and drag **Semitree Chip Lab** from Applications to the Trash.
3. To delete the projects as well, in Finder choose **Go ▸ Go to Folder…**, type `~/Library/Application Support/in.semitree.chiplab`, and move that folder to the Trash. **This deletes every project the app holds, including work that was never synced.** Folders you opened in place aren't in there and stay.
4. Logs are in `~/Library/Logs/in.semitree.chiplab`. Entries in Keychain Access named `in.semitree.chiplab` can be deleted.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| The app can't be opened, or its developer can't be verified | You have a test build, or a damaged download. Download it again from the Mac page |
| Unknown module | The file isn't in the project or has another role. Look at the file tree |
| An include file isn't found | Add its folder under Project Settings, Include folders |
| No waveform | The testbench has no `$dumpfile` and `$dumpvars`, or stops before them |
| The simulation never ends | It needs a `$finish`. Press Stop |
| A folder can't be reached | Its disk was removed or it was moved. Connect it, or choose **Locate Folder…** |
| Google sign-in doesn't come back | Go back to the app and try again. A strict firewall can block the answer to `127.0.0.1`; use the email code instead |
| Sync shows something stuck | Open the Sync Centre. It names the file and the reason |
| Parts of Chip Lab are missing or damaged | Install the app again from its disk image |

### Reporting a problem

**Help ▸ Report a Problem…** makes a report with the versions of the app, macOS and engines, the latest errors, and the state of sync. You see every line before it is saved, and nothing is sent by the app. Source code, project and file names, addresses and tokens are left out. Add what you did in your own words, without confidential design details.
