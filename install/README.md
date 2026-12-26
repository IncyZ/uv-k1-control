# What to put on the radio

UV-K1 Control itself needs no installing. These files go on the **radio**, once, with [UV Studio](https://armel.github.io/uvstudio/), a free web page by the maker of the firmware. Use Edge or Chrome on a computer.

| File | What it is | Do you need it? |
|---|---|---|
| [f4hwn.fusion.v8.0.0.bin](f4hwn.fusion.v8.0.0.bin) | The F4HWN firmware, v8.0.0 Fusion | Yes |
| [Spectrum-for-UV-K1-Control.app](Spectrum-for-UV-K1-Control.app) | The radio's own spectrum, changed to be calmer and to open less on static | Yes, for favourite bands |
| [KScope-PC-with-Exit.app](KScope-PC-with-Exit.app) | Sends the radio's sound to the computer | For Spectrum with PC Sound, Computer sound, the live waterfall, recording and the activity log |
| [BroadcastFM.app](BroadcastFM.app) | FM radio | For the FM radio panel |

To download one, click its name, then the download button (**Download raw file**).

**For the Quansheng UV-K1 only.** The UV-K5 V3 uses the same firmware, but this page hasn't been tried with it. Don't put these files on another model, such as the UV-K5 (older versions) or UV-K10 Pro.

> **At your own risk.** New firmware always carries a small risk of a radio that no longer works, and there is no warranty. Charge the battery first, and don't unplug the cable or switch the radio off while something is being written.

## 1. Put the firmware on

Skip this if the radio already has F4HWN v8.0.0 Fusion. The version shows when you switch it on.

1. Save what you want to keep. If you have stored channels, save them with [CHIRP](https://chirpmyradio.com) first.
2. Switch the radio off. Hold **PTT** and switch it on, which starts flash mode (DFU mode). The screen stays dark. Then plug in the USB-C cable.
3. Open [Flash Firmware](https://armel.github.io/uvstudio/#flash) in UV Studio.
4. Choose **v8.0.0 Fusion** from the list there. Or click **Choose file** and pick `f4hwn.fusion.v8.0.0.bin`: it is the same file.
5. Click **Flash firmware** and choose the radio. Wait until all three steps are done. The radio restarts by itself.
6. The makers advise saving the radio's calibration now: switch it on normally, open [Dump Calibration](https://armel.github.io/uvstudio/#dump-calib), and keep the file safe. It belongs to your radio only.

## 2. Install the apps

1. Switch the radio on normally, without PTT, with the cable in.
2. In UV Studio, open **Apps** in the menu on the left, and connect.
3. Click the **Community** tab, then **Install a .app**. A section called **Install a local app** opens, perhaps at the bottom of the page.
4. Click **Choose file** and pick `Spectrum-for-UV-K1-Control.app`. Leave **Target slot** as it is and click **Install app**. Wait until it has finished.
5. Do the same with `KScope-PC-with-Exit.app` and `BroadcastFM.app`, each in a **free** slot.
6. Click the **Installed** tab. It should list **Spectrum** 1.0+2, **KScope-PC** 1.0.1+2 and **BroadcastFM**, all valid. If not, click **Read apps from radio**.
7. Close UV Studio, because only one page can use the radio at a time.

BroadcastFM and the original Spectrum are also in UV Studio's **Catalog** tab, where one click installs them. The original works with this page too, but static opens it more often. It is here as well: [Spectrum.app](Spectrum.app).

**Did you have Spectrum or KScope-PC already?** Remove the old one first, because both have the same name. That goes for KScope-PC 1.0.1x from this page too: 1.0.1+2 goes back to the radio's main screen faster.

## 3. Try it

1. Open UV-K1 Control, click **Connect** and choose the radio. The top should say **Your radio has v8.0.0 ✓**.
2. Click **Spectrum with PC Sound**. A live spectrum opens after a few seconds, and you hear signals from the computer when it finds them. Start with the volume low.
3. Click **Main screen**, then **Spectrum**. The radio's own spectrum should open.

| What you see | What to do |
|---|---|
| "KScope-PC isn't on the radio yet" | Install it, step 2 |
| "Only the KScope-PC that comes with this page can be closed from here" | The original KScope-PC is on the radio. Press **EXIT** on the radio, then replace the app with the one from here |
| "The spectrum didn't open" | Install Spectrum, step 2 |
| UV Studio can't find the radio | Close every page and program that uses it, UV-K1 Control too. Some USB-C cables only charge, so try another |
| UV Studio has no **Choose file** for apps | You may be in **Third-party projects**. Use **Apps**, then **Community** |

## Where the files come from

The firmware, `Spectrum.app` and BroadcastFM are the [F4HWN project's](https://github.com/armel/uv-k1-k5v3-firmware-custom) own v8.0.0 files, unchanged.

`KScope-PC-with-Exit.app` is [KScope-PC 1.0.1](https://github.com/dobrishinov/uvk1-kscope) by Georgi Dobrishinov with two changes: a command closes it, and it then goes to the radio's main screen, so that UV-K1 Control can give you that screen back. The original needs **EXIT** pressed on the radio, and goes to the list of apps. It isn't an official KScope release, so report problems with it here and not there. To build it yourself, take KScope at commit `c81d46a`, apply [the change](KScope-PC-with-Exit.patch) and run `bash app/build.sh` with arm-none-eabi-gcc 13.2.

`Spectrum-for-UV-K1-Control.app` is F4HWN's Spectrum 1.0 with changes made for this page in December 2026. It isn't an official F4HWN app, so report problems with it here and not there. What is different:

- It waits 1 or 2 ms on each step before it reads the level, so weak signals stand out more. A sweep takes a little longer
- It measures how much more the receiver reads while listening than in a sweep, and allows for that, so static alone seldom keeps a channel open
- The graph covers at least 46 dB, where the original zoomed in on the noise
- Automatic squelch follows the usual noise. A weak signal must also open the radio's own squelch
- The top line shows the signal level in automatic too

The keys are the same. A manual squelch level from the original is on another scale, so start with automatic. To build it yourself, take the firmware at commit `11dae87`, apply [the changes](Spectrum-for-UV-K1-Control.patch) in `App/apps/spectrum` and run `build.sh` there with arm-none-eabi-gcc 13.2.

All are under the [Apache License 2.0](../LICENSE). Credits: [F4HWN](NOTICE-F4HWN.txt), [KScope](NOTICE-KScope.txt).

To check a download, compare its SHA-256:

```
d1e5df2dce5856055f2e6fcc39553575e20125f6263261e3b161ca60287a6a09  f4hwn.fusion.v8.0.0.bin
37402d1af6e974a18ae8e255993f92fce092a7e4bbc40ac1eb7a8827047a23c4  Spectrum.app
b66710658bfde149b6267f08ecb9f0be27b68b060f4e0634a476f12e68da034d  Spectrum-for-UV-K1-Control.app
48bc1a39882ba83fb7c8c6513a145d01ea1d42e427424c7bbbdec6b8f20a0e9c  KScope-PC-with-Exit.app
178317704c2a51999c4dbc61ce0d6bbc0e39452e363fe89c4759446a73f9c523  BroadcastFM.app
```
