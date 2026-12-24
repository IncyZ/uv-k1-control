# UV-K1 Control

A web page that shows the screen of a Quansheng UV-K1 live on your computer and works the radio for you over USB-C.
Click a button for a band, a squelch level or an FM station, and the page presses the right keys on the radio.

**It is for listening. There is no transmit button.**

![The page with the spectrum open, favourite bands beside it, and the keypad, quick buttons and FM radio on the right](docs/screenshot.png)

*The picture uses a simulated radio.*

**[Open the page](https://incyz.github.io/uv-k1-control/)** · [Read the guide](https://incyz.github.io/uv-k1-control/help.html) · [Suggest something](https://github.com/IncyZ/uv-k1-control/issues/new/choose)

## What it does

- Shows the radio's screen live, large and smooth, with a clear spectrum graph.
- Has a full keypad, by mouse or keyboard.
- Sets up whole bands with one click, and saves your own favourites with their squelch.
- Has buttons for things that take several key presses: single VFO, dual watch, scan, backlight and more.
- Works the FM radio, with a list of named stations.
- Locks out dead carriers, for 10 minutes or for good.
- Says what a frequency is for in the UK, and who is on it, from a list you load yourself.
- Saves your settings to a file and loads them again.

## What you need

- A Quansheng UV-K1 with [F4HWN firmware](https://github.com/armel/uv-k1-k5v3-firmware-custom). The page is made for **v7.0.0, Service edition**.
- A USB-C data cable. Some cables only charge.
- Microsoft Edge or Google Chrome on a computer. Firefox, Safari and phones won't work.

## Start

1. Plug the radio in and switch it on.
2. Open the page.
3. Click **Connect** and choose the radio.

There is nothing to install. You can also download this project, unzip it and open `index.html`.

**[The guide](https://incyz.github.io/uv-k1-control/help.html)** explains every button and what to do when something doesn't work.

## Good to know

- **This is an early version.** It has been used on real UV-K1 radios with v7.0.0 Service, on Windows. Other versions, the 2-pin cable, Mac and Linux are untested. In v8 the spectrum is an app you install on the radio first.
- **It changes your radio's settings**, because it presses its keys, just as you would. It never writes firmware or calibration.
- **Your data stays with you.** The page sends nothing anywhere. Favourites, stations and your location are kept in your browser.
- **It is set up for the UK**: the band buttons, the FM range the guesses at FM station names, and what each frequency is for.
- **Check what you may listen to.** The rules differ by country. See [Listening and the law](https://incyz.github.io/uv-k1-control/help.html#law).

## Suggestions and problems

Ideas are welcome, big or small, and you don't need to know any code. See [CONTRIBUTING.md](CONTRIBUTING.md).

## For developers

Plain HTML, CSS and JavaScript, with no build step and nothing to install. See [docs/DEVELOPER.md](docs/DEVELOPER.md).

## Licence and thanks

[Apache License 2.0](LICENSE). The character shapes and the protocol come from the F4HWN firmware, which stands on the work of many people; see [NOTICE](NOTICE).
This project is unofficial and isn't connected with Quansheng or the F4HWN project. It comes with no warranty.
