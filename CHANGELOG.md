# Changes

## 0.4.11 (27 December 2026)

- **Scan my channels** no longer stays on a channel for ever because of static that is much stronger than expected there. After 15 seconds it looks once more: a call is found again at once, and static isn't

## 0.4.10 (27 December 2026)

- Save channels and Load channels now say that they use a **.csv file**
- The Load channels window explains where to get a file and how to change it. It can save the channels of your radio, or an example with 5 channels to start from
- The names of scan lists are read properly from a file that was saved by a spreadsheet
- The Message decoder can take all 7 aircraft channels in turn: 131.850, 131.550, 136.750 and 136.900 MHz too. It spends more time on the ones where it has read messages
- The group ACARS also has 136.750 and 136.900 MHz, if they are saved in your radio
- There is one squelch now, the dashed line. Before, a frequency you typed had one of its own that you couldn't see in the graph, and the Message decoder ignored both. The Message decoder still reads everything, whatever the squelch
- Messages that were read are also in the waterfall, below the time they came: the aircraft, its flight and what it says
- A group with few channels shows their frequencies below the waterfall, each below its own column
- The text under the Message decoder's list always has room for two lines, so the messages below it stay still

## 0.4.9 (26 December 2026)

- Scan my channels has a group **ACARS**, for the text messages of aircraft: 131.525, 131.550, 131.725, 131.825 and 131.850 MHz, if they are saved in your radio
- A thin line in the waterfall joins the marks of one frequency. It fades when nothing more is heard there, and goes with the last mark
- The Message decoder also has 131.850 MHz
- The quick button Save channels now says "to a file", like "from a file" under Load channels
- The text under the Signal meter always has room for two lines, so what is below it no longer jumps up and down

## 0.4.8 (26 December 2026)

- **Wait** now also counts for a short call that had ended before the page could hear it, and a weak call is no longer cut off after 2.5 seconds. The top right of the screen shows LISTENING, WAIT with the seconds left, or ONLY STATIC
- The squelch of the live spectrum can go lower, down to open. The sweep still stops only 5 dB above the noise or more
- Scan my channels has new groups, by frequency, and every channel is in one of them only: **VHF Airband**, **UHF Airband**, **6 metres**, **4 metres**, **2 metres**, **70 cm**, **Marine**, **PMR446** and **CB radio**. All, Airband, Civil air, Military air and the radio's scan lists no longer have a button
- Channels in a scan list named WX get their own group, **Weather**. That is for weather and airfield broadcasts, which never stop. The sweep there finds stations that were already on when it began
- Scan my channels shows the full name from your list of station names, on the screen, under it and in the activity log. The radio only has room for 10 characters. Channels that aren't in the list keep the name you gave them
- The names in the waterfall are fuller too, such as London S34 Daventry N Low. They move to the other side of the signal, or get shorter, where there is no room
- The waterfall of the live spectrum is larger. The squelch line is level with its buttons, the text below the waterfall is smaller, and a channel heard again and again is named less often
- Names for the 6 metre FM channels and repeaters

## 0.4.7 (26 December 2026)

- A new quick button, **Load channels**: puts the channels of a CSV file in your radio, with their scan lists and the names of those lists. It shows what will change first, saves the channels you have, and reads back all it wrote. It is the only button that writes in the radio's memory, and it can only write the channels
- Save channels also gives the names of the scan lists
- Scan my channels: with many scan lists, the group buttons are smaller

## 0.4.6 (26 December 2026)

- A new quick button, **Save channels**: saves the channels stored in your radio as a CSV file that the program CHIRP opens. It only reads the radio

## 0.4.5 (26 December 2026)

- **Scan my channels** gets through your channels much faster when the squelch is set low. Static reads differently on every channel while the radio listens, and one value for them all let it hold some of them for up to 24 seconds. The page now learns it for each channel, and a stop on nothing but static ends after about a second
- Fixed: on military UHF channels the sweep could get stuck going to and fro between two of them

## 0.4.4 (26 December 2026)

- A new quick button, **Scan my channels**: sweeps the channels saved in your radio, plays what it hears on the computer and shows each channel's name. Every channel gets its own squelch line. Buttons under the screen choose a group: airband, civil, military, 2 metres, your own scan lists and more. Mode switches between automatic, FM, AM and USB
- **Wait** in the Computer sound panel: how long it stays after a signal ends before it sweeps on, 1 to 15 seconds. It was always 2.5, and static could make it much longer. A false stop now ends after about a second
- **Skip**, beside Hold: leaves a signal and sweeps on, and comes back there once it has ended
- Decode message and Hold are always there under the spectrum, greyed until it has stopped on a signal

## 0.4.3 (26 December 2026)

- A new quick button, **Key map**: what every key and menu number does, with your radio's own settings read from it at that moment. It can be printed
- Read messages, beside Hold, is now called **Decode message**, because it starts the Message decoder
- ▲ on the page always goes up and ▼ down. On the UV-K1 they worked the opposite way around
- Stop under Computer sound goes back to the radio's main screen
- The quick buttons have one look. Menu, FM radio and Computer sound are gone: the MENU key, the FM radio section and Spectrum with PC Sound do the same

## 0.4.2 (26 December 2026)

- Closing Computer sound goes back to the radio's main screen much faster, without a half-drawn screen
- A new KScope-PC for the radio, 1.0.1+2, in [install](install/README.md). It closes straight to the main screen. If you have 1.0.1x, remove it and install this one. 1.0.1x still works
- Two spectrum buttons, next to each other: **Spectrum with PC Sound** opens the live spectrum, and **Spectrum** opens the radio's own
- The Auto / Manual quick button is gone. A / M beside the spectrum does the same

## 0.4.1 (26 December 2026)

- A new Spectrum app for the radio, in [install](install/README.md): a calmer graph, and static keeps channels open far less. The original still works
- Choosing a channel in the Message decoder starts it, and the big screen shows the band around it. Listen does the same when no spectrum is on
- When the spectrum stops on a signal on one of the Message decoder's channels, the decoder's list changes to that channel
- The Message decoder tries to read every signal the spectrum stops on, on any frequency, without Start. Read messages is there for every frequency. On a named airband channel it says that people talk there
- More aircraft messages explained: fault reports, changing from one group of controllers to the next, and the later parts of long messages
- The Message decoder can listen to the three main aircraft channels in turn: the first choice in its list
- The Message decoder's list is kept for a day, also when the page is closed. When nothing comes, it says why: too much background noise, or just a quiet spell
- AM or FM under Computer sound changes with the band on the live spectrum. It could stay on AM after an aircraft channel
- Computer sound no longer stays on plain static when the noise has changed: it measures the radio again and sweeps on
- The Spectrum button opens the spectrum with sound on the computer, which draws much better. Without the KScope-PC app it opens the radio's own, and so does F and then 5
- The Computer sound panel is always there, also on the radio's own screens. Its Start and Listen start KScope-PC
- Computer sound, clicked again, and EXIT go all the way back to the radio's main screen. They could stop at the radio's list of apps
- A W / N / S button beside the spectrum switches automatic squelch between WEAK, NORM and STRG, on both spectrums

## 0.4.0 (25 December 2026)

- Message decoder: explains many aircraft messages in plain words: position and height, talk with controllers, log-ons, ocean clearances, airport information requests, expected landing
- A button at the top says when a newer version of the page is ready
- The Message decoder's list stays when the page is refreshed

## 0.3.1 (25 December 2026)

- Message decoder: a repeated message is shown once, with a count and the last time

## 0.3.0 (25 December 2026)

- With Computer sound on, a favourite band plays sound at once, and has its own squelch for the live spectrum
- Message decoder (it was Packet data): also reads text messages from aircraft (ACARS), and says in plain words what each channel is for. When the spectrum stops on one of its channels, Read messages beside Hold starts it
- The FM radio section opens and closes, and is closed at first
- In the radio's list of apps, the name above the chosen one is smooth too, and the names line up

## 0.2.0 (25 December 2026)

- The firmware and apps for the radio are in `install`, with how to install them
- Set up for F4HWN v8.0.0 Fusion, where the spectrum and FM radio are apps. v7.0.0 still works
- FM radio on the Fusion firmware no longer looks like a lost connection after 3 seconds
- After a page refresh with the spectrum or another app open, no more half-drawn screen: the page waits about 3 seconds for the whole one
- Live spectrum with sound: while Computer sound is on, the page draws the band with a signal meter and a 3-minute waterfall coloured by strength, stops on signals and plays them on the computer. Favourite bands, arrows, Hold, lockouts, station names and the FM list work with it, and it can show up to 1024 steps at once
- The keypad and all the quick buttons stay while Computer sound is on
- Computer sound over USB-C, with no audio cable: listen on the computer, squelch, record, and read Morse. It needs the Fusion firmware and the KScope-PC app on the radio. The KScope-PC in `install` can be closed from the page
- Aircraft and other AM sound over USB-C is brought up to an even loudness
- Activity log: notes every signal heard with time, frequency, name and length, and records each one while Computer sound is on. Play what you missed, save it as WAV, or save the list for Excel
- Packet data: reads packet radio and APRS, at 1200 and 9600 baud, from the sound over USB-C
- Morse decoder, for sound from an audio cable, a microphone or a recording
- Hold button: stay on one frequency, then go back to the same spectrum
- Single VFO, Dual watch, Cross band and Hold no longer fail now and then with "RxMode wasn't where it should be"
- On FM with automatic squelch, the page makes the spectrum move on when only static is left on a channel
- The Spectrum button uses 12.5k bandwidth on FM
- Full screen button, for only the radio's screen
- Shows which firmware version your radio has, and warns if it isn't the one the page is made for
- A link to free UK airband names, with instructions, under Station names

## 0.1.0 (first public version)

- Live screen with smooth text and spectrum, over USB-C or a 2-pin cable
- Keypad, keyboard shortcuts and 16 quick buttons
- Your own favourite bands, saved with all their settings
- Controls beside the spectrum for steps, bandwidth, mode, squelch and jump, and arrows to move along the band
- Signal meter on the spectrum screen, with the S number, in the same style as the main screen's
- FM radio panel with a station list
- A layout that fits itself to the window, from laptops to wide screens
- Lockouts for dead carriers
- What each frequency is for in the UK
- Station names from your own CSV or Excel files, nearest first
- Settings saved to a file and loaded again
