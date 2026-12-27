# Using the camera

**Turn on:** plug it in. It is ready in about half a minute.

**Turn off:** pull the plug. (Settings > Restart or switch off, is gentler, if you have the phone out.)

**First time on the iPhone**
1. Settings > Wi-Fi: choose the network whose name starts with `LN-`. The name and
   password are in `/var/lib/picam-net/wifi.json` on the Pi.
2. If the iPhone says there is no internet, choose to stay connected.
3. Open Safari and go to `http://10.42.0.1` (type the `http://`).
4. Log in with the name and password you chose when you installed it.
5. Share > Add to Home Screen makes it look like an app.

**Clock:** the Pi forgets the time without power. Opening the page sets it from the
phone. Clips made before that are listed as "Time uncertain" and can be corrected.

**Space:** when the card is nearly full, the trash goes first, then the oldest clips.

**Repairs over Wi-Fi:** Settings > Wi-Fi > Allow repairs over Wi-Fi opens SSH for three hours.

**Page does not open?** Check that the phone is on the `LN-` network, then pull the plug,
wait ten seconds and plug it in again.

**Lost a password?** Connect the Pi to the router with a cable and log in from the PC with SSH and your key.
- Wi-Fi: `cat /var/lib/picam-net/wifi.json` shows the name and password.
- Page: make a new one with the line under "On the Pi, once" in the README, then `systemctl restart picam-web`.

**Guard:** the line above the tabs is green when movement is recorded and red when it is not.
It is grey for a moment while the page asks the camera.
The button on Live turns the guard off or on. After a restart the guard turns itself on.

If the camera gives no picture at all for 10 minutes, the Pi restarts itself, at most once a day. "What happened" in Monitor says so.

**Live picture:** off until you press play. While it plays, tap beside the buttons to show or hide them. It pauses
after 10 minutes, or when you leave. If the picture stops for 3 seconds it turns dark and says "Waiting for the picture". The darker picture with a play button is the last one, or the newest recording blurred, not live.

**Library:** All shows everything as small pictures. Day, Week and Month show when things
happened: tap a bar or a date to see what is in it, swipe to go back in time. The button at the top right
filters, selects many at once, and opens the trash. Hold a finger on a picture to start selecting; then
each day has its own Select. In an open recording, swipe to the next one; everything about the file is below the buttons.

**Date and time in the picture** (Settings > Camera, on from the start): written small at the bottom left of every new
video and photo, with resolution, fps, and "Movement" and "Night mode" when they are true (the sharpest photo: only time
and resolution). Live then does not repeat these; it only says if it is recording and why, and if night mode is on auto.
The text stays there wherever you send the file and cannot be removed afterwards. Swedish time. "Time not set" means the camera had lost power and no phone had opened the page yet.

**Night mode** (Settings > Camera): when it gets really dark the camera slows down by itself, in steps
from 30 to 10 pictures a second, so each one gets more light. Fast movement then blurs. "Night mode 1", 2 or 3 on the
live picture shows how far it has gone. The small text says if it is on auto or off.
A lamp helps more.

**Now and Target** on the live picture, when the date and time in the picture are off: what reaches your phone, and what the camera is set to.

**Try the sensitivity** (Settings > Movement): shows when the camera notices you. Movement is
not recorded meanwhile. Up to 10 minutes, then the guard is back.

**Saving:** open a recording, or hold a picture in the Library to select several. The big button is the best way on
your phone, the small one under it the other way. Several files come as one zip file: tap it in Files to open it.
Files can keep it in iCloud Drive; it goes up when the phone has internet again.

**Save to Photos** needs the secure page. Set it up once on each phone, on the camera's Wi-Fi:
1. In Safari (other browsers cannot do this step): Settings > Save to Photos > Get the certificate. Tap Allow.
2. iPhone Settings > Profile Downloaded > Install.
3. iPhone Settings > General > About > Certificate Trust Settings: turn on the one named Picam.
4. Open `https://10.42.0.1`, also in Brave, and log in. Make a new home screen icon from this page.

**Slow saving?** Try radio channel 1 or 11 (Settings > Wi-Fi), or Medium quality (Settings > Camera).

**From the home network (cable):** the page is closed there. Settings > Wi-Fi > Show this page on
the home network opens it for one hour.
