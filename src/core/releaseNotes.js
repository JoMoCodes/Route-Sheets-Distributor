'use strict';
// "What's new" notes shown once after the app updates and on the Features log page. Add an
// entry at the top for every release, newest first. Write them ELI5-style for the person
// using the app, not for developers: plain words, short sentences, no code or file names.
// See CLAUDE.md.

const RELEASE_NOTES = [
  {
    version: '1.5.16',
    items: [
      'New "About" page at the bottom of the left menu.',
      'It says plainly that the app is not made by or connected to Amazon, Slack or Google.',
      'It also lists the free building blocks the app is made with, and shows the license for each one. Click a name to read it.',
    ],
  },
  {
    version: '1.5.15',
    items: [
      'Anyone can use "Sign in with Google" now. You no longer have to ask us to add you first.',
      'The "Ask to be added" button is gone, because nobody needs it any more.',
      'Google may show a page that says "Google hasn\'t verified this app". Click "Advanced", then "Go to Route Sheet Distributor". The app now tells you this next to the "Sign in with Google" button.',
      'Google is still reviewing the app. Until it finishes, it shows that page to everyone.',
    ],
  },
  {
    version: '1.5.14',
    items: [
      'The app and its installer are now signed by Delivery Trainer LLC. Windows shows that name as the publisher instead of "Unknown publisher".',
      'Nothing changes in how you use the app. Updates still arrive the same way, with the green "Restart to update" button.',
      'From now on the app only accepts updates that are signed by Delivery Trainer LLC. This keeps anyone else from slipping in a fake update.',
      'When you install on a new computer, Windows may still show its blue "Windows protected your PC" box for a while. Click "More info", then "Run anyway". It should go away as more people install the app.',
    ],
  },
  {
    version: '1.5.13',
    items: [
      'The Email settings page now has a link to the privacy policy, which explains what Sign in with Google can and can\'t do with your account.',
      'The privacy policy now also says what happens to your Gmail address when you click "Ask to be added".',
    ],
  },
  {
    version: '1.5.12',
    items: [
      'The frosted look is now much more see-through. You can see a blur of whatever is behind the window.',
      'The side menu, the top bar and the space between the boxes are the see-through parts.',
      'The boxes, buttons and pop-up windows stay solid, so everything in them is as easy to read as before.',
      'Turn it on and off with the "Change Appearance" button at the bottom left, the same as before. It still needs Windows 11.',
    ],
  },
  {
    version: '1.5.11',
    items: [
      'New "Change Appearance" button at the bottom left, under Light mode. Click it for a frosted look, where your desktop\'s colors show softly through the window.',
      'Click it again to go back to the plain look. The app remembers your choice.',
      'The frosted look works in Dark mode and Light mode. Switching between them keeps it on.',
      'It needs Windows 11. On Windows 10 the app keeps the plain look and tells you why.',
      'The frosted look turns plain while another window is in front. That is how Windows does it.',
      'If High contrast is on, the app stays plain so the text is as easy to read as possible.',
      'You can also pick Plain or Frosted on the How to use page, under "Make the app easier to see".',
    ],
  },
  {
    version: '1.5.10',
    items: [
      'The app now times how long it takes to open, every time you open it.',
      'You can see the last 10 times at the top of the Features log page, under "How fast the app opens".',
      'Each time is split into three parts: Windows starting the app, the app getting ready, and showing the screen. This tells us where a slow start comes from.',
      'Click "Copy" there to copy the times, so you can paste them into a message.',
      'The app does a little less work when it opens. It waits a few seconds before it checks for an update, so the check does not slow the start.',
    ],
  },
  {
    version: '1.5.9',
    items: [
      'New installs now start with a "Set up your email" page. You set up email once, then you can use the app.',
      'The easy way is "Sign in with Google". The other way is a Gmail App Password. The app checks the password with Gmail before it lets you in.',
      'If your email was already set up, nothing changes for you. You will not see that page.',
      'Sign in with Google is still being approved by Google, so it only works for people we have added. A new "Ask to be added" button sends us your Gmail address so we can add you. It is on the "Set up your email" page and in Email settings.',
      'If you send with an App Password, the app asks one time if you want to switch to Sign in with Google. Click "Keep what I have" to stay as you are.',
    ],
  },
  {
    version: '1.5.8',
    items: [
      'The app now warns you if the Routes file does not go with the route sheet PDF.',
      'It checks the station and the day in the Routes file\'s name against the ones printed on the route sheets.',
      'If they are different, a red box on the Distribute page tells you which day and station each file is for.',
      'The same warning shows on the pad check before you email everyone, so sheets do not go to the wrong drivers.',
      'To fix it, click "Auto find" or "Replace…" in the red box and load the right Routes file.',
      '"Auto find" now reads the day in the Routes file\'s name too, like it does for the PDF. A Routes file named for today is picked first, and one named for another day is skipped.',
      'If you downloaded Routes files for more than one station, it picks the one for the same station as your PDF.',
      'If you downloaded the same file more than once, like "(1)" and "(2)" copies, "Auto find" uses the one with the highest number.',
      'After "Auto find all" or "Auto find and email all", if drivers on today\'s routes have no email address, the app asks if you want to load a new Associate Data file first. You can drop the file in, pick it, or let the app find it, or carry on without one.',
    ],
  },
  {
    version: '1.5.7',
    items: [
      'New "Auto find and email all" button at the top right. One click loads today\'s files from your Downloads folder, asks you for the pads, then emails every route sheet that is ready.',
      'When you click "Email all", a window now shows the emails going out. A little envelope flies to the drivers for each one, and a bar fills up as it goes.',
      'The window lists every route with its driver, and shows if it is waiting, sending, sent, or not sent and why.',
      'You can click "Hide" and keep working. The emails keep sending. Click the button at the top right to bring the window back.',
      'Routes the app could not match show in a "Waiting on you" box in the same window. Pick the driver and that route sheet is emailed right away, while the others keep going.',
      'You can now type the pads right in the window that opens before sending. The send button stays off until every wave has a pad. If you really have no pad, click "Send without pads".',
    ],
  },
  {
    version: '1.5.6',
    items: [
      'New "Auto find all" button on the Distribute page. Click it and the app looks in your Downloads folder and loads your files for you.',
      'Each box also has its own "Auto find" button. Use it to find just that one file.',
      'It picks up the route sheet PDF and the Routes file you downloaded today. It never uses yesterday\'s files.',
      'It also loads a new Associate Data file if you downloaded one today.',
      'If one file is missing, the others still load. The app tells you what it could not find, like when there is no new Associate Data.',
      'Each time a file is not found, the app reminds you what to do next. A "Show me where to get it" button opens the steps for that file.',
      'The files can have any name. The app looks inside each one to tell what it is.',
      'A route sheet PDF with today\'s date in its name is picked first. It still counts if you downloaded it the night before. A PDF named for another day is skipped.',
      'Nothing else changed. You can still click "Import…" or drag the files onto the window.',
    ],
  },
  {
    version: '1.5.5',
    items: [
      'You can now change a driver\'s email address in the app. On the Associates page, click "Change" (or "Add") next to their email.',
      'If a route says no email is on file, click "Add email" right on that route.',
      'The app checks that the address looks right before saving it.',
      'Your change is kept when you import new Associate Data. A blue "Changed" tag shows which emails you changed. To keep it everywhere, also update the email in Cortex.',
    ],
  },
  {
    version: '1.5.4',
    items: [
      'Each saved run on the History page now has a "Summary" button. It shows what happened that day without opening the run.',
      'The summary lists every wave with the pad you typed, and each route in it with its driver.',
      'For each route it shows if the sheet was emailed, sent another way, did not send (and why), or was not sent at all, with the time.',
      'It also shows the pad that was on the email when it went out. If you changed the pad after sending, it is shown in red so you can tell which drivers got the old pad.',
      'It lists problems from that day too, like pages the app could not read, routes with no page, waves with no pad, and people who did not get a route sheet.',
      'From now on the app also remembers emails that failed to send, so they show in the summary. Runs saved before this update show what was sent, but not the pad on each email or failed sends.',
    ],
  },
  {
    version: '1.5.3',
    items: [
      'Before "Email all" sends anything, a new "Check the pads before sending" window lists every wave with its pad in a big blue box. Press "Change pads" to fix one, or "Pads are right" to send.',
      'That window warns you in yellow when a wave has no pad, or when the same pad is typed for two waves, which is often a typo.',
      'The "Pad for each wave" box on the Distribute page now has a "Drivers will see" line, like "10:00 AM → Pad 2", so you can check every wave at a glance.',
      'A wave with a pad now shows it in a blue box, and a short message tells you which wave got which pad each time you change one.',
      'When you send one route sheet by itself, the message afterwards says which pad was on it.',
      'If you typed a pad and quickly moved to the next box, what you typed could disappear. It now stays.',
    ],
  },
  {
    version: '1.5.2',
    items: [
      "When the app finds a route's page but can't read the tables on it, the message on the Distribute page now says exactly that, and tells you to check the original page and send it so the driver uses the attached PDF. It used to say \"numbers did not add up\".",
    ],
  },
  {
    version: '1.5.1',
    items: [
      'The "Load Out PDF" box from version 1.5.0 has been removed, along with the per-route pad box. It was added by mistake.',
      'Pads work the way they did before: type one pad per wave time in "Pad for each wave" on the Distribute page.',
      'If a page could not be read and you send it anyway, the email tells the driver to use the attached PDF page instead of showing an empty bag list.',
    ],
  },
  {
    version: '1.4.3',
    items: [
      'Very long routes, whose bag list runs onto a second page of the PDF, now work. Before, they showed as "Route sheet numbers did not add up" and the extra page was flagged as "not a route sheet".',
      'The driver\'s PDF for such a route includes both pages, and the Route Sheets page lists both page numbers.',
      'Blank pages at the end of the PDF are skipped quietly.',
    ],
  },
  {
    version: '1.4.2',
    items: [
      'Route sheet PDFs downloaded from October 10, 2026 onward are read correctly again. Amazon changed how the PDF is made, so the app could not find the "bags" and "overflow" headings. Every route showed "Route sheet numbers did not add up" and nothing could be sent.',
      'Older PDFs still work the same as before.',
    ],
  },
  {
    version: '1.4.1',
    items: [
      'On each route sheet email, the pad now sits in a tall blue box on the right, next to the route, staging, wave and date. It used to be a wide box underneath them.',
      'The date now has its own dark red box with white writing, so drivers can quickly check they have the right day.',
      'That box shows the full day name, like "Friday", with the rest of the date underneath it.',
      'The greeting at the top of the email says the full day name too.',
      'The words "Pad #" and "Date", and the pad number, are big and bold, so drivers can spot them at a glance.',
      'The words in every box at the top of the email are now centered.',
      'The top of the email takes up less room, so drivers see their bag list sooner.',
    ],
  },
  {
    version: '1.4.0',
    items: [
      'After you import the route sheet PDF, a new "Pad for each wave" box on the Distribute page lists every wave time. Type the pad number next to each one.',
      'The pad shows in a bright blue box near the top of every route sheet email, so drivers can\'t miss it. The email subject line says it too.',
      'Each route\'s pad also shows in the All routes list, on the Route Sheets page, and in the summary files from Export all. Pads are saved with the day\'s run.',
    ],
  },
  {
    version: '1.3.0',
    items: [
      'New "How to use" page in the left menu. It walks you through each day step by step, explains the colors, and lists what to do when something goes wrong.',
      'Make the text bigger with the A+ button at the bottom-left, or hold Ctrl and press +. The app remembers your size.',
      'On How to use you can also turn on High contrast, which makes gray text darker and easier to read.',
      'Still stuck? The How to use page has an "Ask a question" button that opens the app\'s help forum.',
    ],
  },
  {
    version: '1.2.1',
    items: [
      'Each box on the Distribute page now has a "?" button. Click it to see where to download that file, with pictures.',
      'The Associate Data and Routes File help links you straight to Cortex. The Route Sheet PDF help links you to Slack.',
      'The Import buttons on the Distribute page now line up with each other.',
    ],
  },
  {
    version: '1.2.0',
    items: [
      'New "Features log" page in the left menu. It shows what changed in every version, so you can look back any time.',
      'Each new day, the app asks if you want to clear out the old days\' runs. Your driver list (Associate Data) and settings always stay.',
      'If your driver list is over a month old, the Associate Data box turns yellow and reminds you to import a fresh one.',
      'On the History page you can now open the folder where your runs are saved, or pick a new folder. Your old runs move to the new folder too.',
    ],
  },
  {
    version: '1.1.1',
    items: [
      'Updates now install quietly. Click "Restart to update" and the app reopens by itself, with no setup screens.',
      'The installer now asks whether you want a desktop shortcut.',
      'This "What\'s new" window appears once after each update. Reopen it any time from the bottom-left corner.',
    ],
  },
  {
    version: '1.1.0',
    items: [
      'Email route sheets straight from the app. Set it up once in Email settings with a Gmail App Password.',
      '"Send email" on a route sheet sends it to that driver, with the original PDF page attached.',
      '"Email all" sends every ready route sheet that hasn\'t been sent yet. Each driver gets their own email.',
    ],
  },
  {
    version: '1.0.0',
    items: ['First release.'],
  },
];

/** Compares "1.2.3" style versions: negative if a < b, 0 if equal, positive if a > b. */
function compareVersions(a, b) {
  const pa = String(a).split('-')[0].split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b).split('-')[0].split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Notes for versions after `fromVersion` up to and including `toVersion`, newest first. */
function notesBetween(fromVersion, toVersion) {
  return RELEASE_NOTES.filter((n) => compareVersions(n.version, fromVersion) > 0 && compareVersions(n.version, toVersion) <= 0);
}

module.exports = { RELEASE_NOTES, compareVersions, notesBetween };
