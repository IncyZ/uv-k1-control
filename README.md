# UV-K1 Control

A web page that shows the screen of a Quansheng UV-K1 live on your computer and works the radio for you over USB-C.
Click a button for a band, a squelch level or an FM station, and the page presses the right keys on the radio.

**It is for listening. There is no transmit button.**

![The live spectrum with its waterfall, favourite bands and the activity log beside it, and the keypad, quick buttons and sound panel on the right](docs/screenshot.png)

*The pictures use a simulated radio.*

**[Open the page](https://incyz.github.io/uv-k1-control/)** · [Read the guide](https://incyz.github.io/uv-k1-control/help.html) · [Suggest something](https://github.com/IncyZ/uv-k1-control/issues/new/choose)

## What it does

- **Plays the radio's sound on your computer** over the same USB-C cable, with no audio cable.
- **Live spectrum and waterfall:** it sweeps a band, stops when somebody talks, plays them and says who is listed there. The waterfall shows the last 3 minutes, coloured by strength.
- **Scans your saved channels** in the same way, with their names.
- **Activity log:** notes every signal with its time, frequency, name and length, and records each one. Leave it running and play what you missed.
- Reads text messages from aircraft (ACARS) and says in plain words what is in many of them. Also reads Morse, and amateur packet radio such as APRS.
- Shows the radio's own screen live, large and smooth.
- Has a full keypad, by mouse or keyboard.
- Sets up whole bands with one click, and saves your own favourites with their squelch.
- Has buttons for things that take several key presses: single VFO, dual watch, scan, backlight and more.
- Works the FM radio, with a list of named stations.
- Locks out dead carriers, for 10 minutes or for good.
- Says what a frequency is for in the UK, and who is on it, from a list you load yourself.
- Saves your settings to a file and loads them again.

## What you need

- A Quansheng UV-K1 with [F4HWN firmware](https://github.com/armel/uv-k1-k5v3-firmware-custom) **v8.0.0, Fusion edition**, and three small apps on the radio.
  **[All the files, and how to install them](install/README.md)**, are here. You do this once.
- A USB-C data cable. Some cables only charge.
- Microsoft Edge or Google Chrome on a computer. Firefox, Safari and phones won't work.

## Start

1. Put the [firmware and apps](install/README.md) on the radio, if you haven't yet.
2. Plug the radio in and switch it on.
3. Open the page.
4. Click **Connect** and choose the radio.
5. Click **Spectrum with PC Sound** to see the band and hear it on the computer, or **Spectrum** for the radio's own.

![The radio's own spectrum on the page](docs/spectrum.png)

Nothing is installed on your computer. You can also download this project, unzip it and open `index.html`.

**[The guide](https://incyz.github.io/uv-k1-control/help.html)** explains every button and what to do when something doesn't work.

## Good to know

- **This is an early version.** It is used on a real UV-K1 with v8.0.0 Fusion, on Windows. The 2-pin cable, Mac and Linux are untested.
- **It changes your radio's settings**, because it presses its keys, just as you would. One button, Load channels, writes the stored channels in its memory, after showing what will change. The page never writes firmware or calibration.
- **Your data stays with you.** The page sends nothing anywhere. Favourites, stations, recordings and your location are kept in your browser.
- **It is set up for the UK**: the band buttons, the FM range, the guesses at FM station names, and what each frequency is for.
- **Check what you may listen to.** The rules differ by country. See [Listening and the law](https://incyz.github.io/uv-k1-control/help.html#law).

## Suggestions and problems

Ideas are welcome, big or small, and you don't need to know any code. See [CONTRIBUTING.md](CONTRIBUTING.md).

## For developers

Plain HTML, CSS and JavaScript, with no build step and nothing to install. See [docs/DEVELOPER.md](docs/DEVELOPER.md).

## Licence and thanks

[Apache License 2.0](LICENSE). The character shapes and the protocol come from the F4HWN firmware, which stands on the work of many people. The sound comes from [KScope](https://github.com/dobrishinov/uvk1-kscope) by Georgi Dobrishinov. See [NOTICE](NOTICE).
This project is unofficial and isn't connected with Quansheng, the F4HWN project or KScope. It comes with no warranty.
