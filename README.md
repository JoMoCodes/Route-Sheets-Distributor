# Route Sheet Distributor

**What it does, in one sentence:** you give it today's route sheet PDF, and it works out which driver each page belongs to, then turns each page into a neat email the driver can read on their phone.

**Why you can trust it:** it only matches a page to a driver when the Transporter ID matches *exactly*. If something doesn't line up, it never guesses. It stops, tells you what's wrong in plain words, and lets you decide.

---

## Install (Windows)

1. **Download the app.** Go to [routesheets.deliverytrainer.com/start](https://routesheets.deliverytrainer.com/start) and click **Download for Windows**. That page also walks you through installing and setting up, with pictures.
2. **Open the file you downloaded.** You'll usually find it in your **Downloads** folder.
3. **If Windows shows a blue "Windows protected your PC" box,** click **More info**, then **Run anyway**. The box should say the publisher is **Delivery Trainer LLC**. It can still appear for a while because the app is new to Windows, not because anything is wrong.
4. **Follow the installer.** Keep the default choices and click **Next** / **Install**, then **Finish**. On the **Shortcuts** step, leave **Create a desktop shortcut** ticked if you want one on your desktop (untick it if not). The app is always added to the Start menu.

That's it. From now on the app **updates itself**: when a new version is out, a green **Restart to update** button appears at the bottom-left of the app. Click it and the update installs quietly in the background (no setup screens), keeping your shortcuts and data, and the app opens again by itself.

> **Can't install programs on this computer?** On the same release page, download the file ending in `-portable.exe` instead. Double-click it and the app runs straight away, with no installing. It won't update itself, though, so you'll need to download the newest one yourself now and then.

---

## Using it every day

### Step 1: Give it your driver list (only once)

Click **Import…** on the **Associate Data** box and pick your Associate Data `.csv`.

The app remembers it. You only do this again when your list changes, like when someone new starts or you add email addresses.

### Set up email (only once, optional)

To send route sheets straight from the app, open **Email settings** (left menu) and click **Sign in with Google**.

1. Google opens in your web browser. Pick the Gmail account the emails should come from.
2. Google asks if the app may send email for you. Make sure that box is ticked, then click **Allow** (or **Continue**).
3. Come back to the app. It now says **Signed in as** your address.
4. Click **Send test email** to check it works.

The app can only **send** email. It cannot read your mail, and it never sees your Google password. The sign-in is encrypted and only works for your Windows account on this computer. Click **Sign out** to remove it. Gmail allows about 500 emails a day.

Two optional boxes on the same page: **Sender name** (shown next to your address) and **Send me a copy** (every route sheet email is also BCC'd there).

If the app ever says to sign in again, just click **Sign in with Google** once more. Google sometimes ends a sign-in by itself.

**The other way: an App Password.** If your copy of the app says **Sign in with Google** is not available, or you'd rather not use it, open **Advanced: use an App Password instead** on the same page and enter:

- **Gmail address to send from:** the Gmail account the emails come from.
- **App Password:** a special 16-letter password from Google, not your normal one. To get it: sign in to that Gmail account, turn on **2-Step Verification** (Google Account → Security), then open [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords), type a name like "Route Sheets", and click **Create**. If you already made one for the Weekly Performance App, you can use that same one.

Click **Save**, then **Send test email**. If you already set up an App Password before, it keeps working and you don't need to do anything. If you have both, the app sends with your Google sign-in, and only uses the App Password when you are signed out.

You can skip this: the copy and draft buttons below work without it.

### Step 2: Give it today's files

- On the **Route Sheet PDF** box, click **Import…** and pick today's route sheet PDF.
- On the **Routes File** box, click **Import…** and pick today's Routes export (the `.xlsx`).

**Shortcut:** drag all the files onto the app window at once.

**Even quicker:** click **Auto find all**. The app looks in your **Downloads** folder and loads the files you downloaded today. Each box also has its own **Auto find** button for just that file. If a file isn't there, the others still load and the app tells you what it couldn't find.

### Step 3: Check the Distribute page

The boxes along the top count everything up for you. Then work down the page:

- **Pad for each wave:** every wave time from the PDF, with a box to type its pad number. The pad goes in a blue box on every route sheet for that wave, so drivers know where to load.
- **Ready to send:** a perfect match. Nothing to do.
- **Choose who gets these route sheets:** the route lists two (or more) drivers, and you pick who gets the sheet. Click **Send to [name]** on the right person, or **Don't send**.
  - A green **★ Suggested** tag shows when the choice seems obvious. For example, the other driver is also listed on other routes.
  - **Accept all suggestions** picks every suggested driver in one click. You can still change any of them afterwards.
- **No exact match:** the app couldn't find the right driver, and it tells you why. For example, the driver isn't on your list or is marked INACTIVE. Choose who should get it from the drop-down and click **Assign**, or click **Don't send**.
- **On the routes file but missing from the PDF:** there's no page for that route, so there's nothing to send. Get the missing page and import the PDF again.
- **People who won't get a route sheet:** a list of every driver who is getting nothing right now, and why. Check this before you send anything.
- **All routes:** every route in one table. Click a row to see its sheet. If you made a choice, **Change** lets you undo it.

### Step 4: Send the sheets

Open the **Route Sheets** page and click a route on the left. You'll see exactly what the driver's email will look like. Then pick one:

| Button | What it does |
|---|---|
| **Send email** | Sends the sheet to the driver right away, with the original PDF page attached. Needs email set up (see above). |
| **Copy for email** | Copies the sheet. Paste it into any email (Ctrl+V) and the table keeps its layout. |
| **Open email draft** | Opens a ready-to-send Outlook email with the driver's address, a subject, the sheet, and the original PDF page attached. |
| **Copy + open mail app** | Copies the sheet and opens your normal email app with the address and subject filled in. Paste the sheet into the body. |
| **Save PDF page** | Saves just this route's page from the original PDF. |
| **View original page** | Opens this route's page from the original PDF so you can double-check it. |

After you send, copy or open a draft, the route gets a ✓ so you can see what you've done. You can also click **Mark as sent**.

**Doing them all at once:** **Email all** (top right) emails every ready route sheet that isn't marked as sent yet, each driver getting their own email. It asks you first, and at the end tells you anything that couldn't be sent and why. Routes with no email address on file are left out. **Export all** saves an email draft and a PDF for every route that's ready, plus a summary report, into a folder you choose.

### Coming back later

Every day's work is saved, including your choices. Open **History** to reopen an older day. **New run** (top right) starts a fresh one.

The first time you open the app on a new day, it asks whether to clear the runs from earlier days. Click **Clear** to start fresh or **Keep them** to leave History as it is. Your Associate Data and settings are never cleared.

Once your Associate Data is over a month old, the **Associate Data** box on the Distribute page turns amber and the app reminds you to import the latest file.

To see what changed in each version of the app, open **Features log** in the left menu.

### Help and easier reading

Open **How to use** in the left menu for step-by-step help, what the colors mean, and what to do when something goes wrong.

Hard to read? Click **A+** at the bottom-left to make the text bigger (or hold **Ctrl** and press **+**). On **How to use** you can also switch to **Light** colors or turn on **High contrast**. The app remembers your choice.

Still stuck? [Ask a question](https://github.com/JoMoCodes/Route-Sheets-Distributor/discussions/categories/q-a) on the app's help forum.

---

## How it makes sure nothing is wrong

**A sheet only goes out on its own when all four of these are true:**

1. The route has a page in the PDF.
2. The numbers on that page add up. The app counts the bags and overflow packages itself and checks that they match the totals printed on the page.
3. The Routes file lists exactly **one** driver for that route.
4. That driver's Transporter ID is on your driver list and marked **ACTIVE**.

If any of these fail, the route waits for you, with the reason shown.

**Some other things it does:**

- **It matches by Transporter ID, never by name.** Names are only compared as a double-check: "Alex Rivera" and "Alex James Rivera" are fine, but a completely different name gets a warning.
- **Blank stays blank.** If the original sheet has an empty box (like a missing Sort Zone), the app keeps it empty and points it out to you and to the driver. It never fills it in or shifts the row.
- **Nothing gets lost.** A route with no page, or a page with no route, is always listed with the reason.

---

## Where your data lives

Everything stays **on your computer**, in `%APPDATA%\Route Sheet Distributor\data`. Click **Open data folder** in the app to see it.

Your saved runs (each day's route sheets and choices) go in the **output folder**. On the **History** page, **Open output folder** shows it, and **Change output folder…** lets you pick another one, like a folder in Documents. Your saved runs move to the new folder with it. Nothing is uploaded anywhere, except the route sheet emails you choose to send through your Gmail account.

---

## For whoever maintains the app

### Releasing a new version

1. Open `package.json` and bump `"version"` (for example `1.0.0` → `1.0.1`).
2. Add a short entry for that version at the top of `src/core/releaseNotes.js`, in plain words, like you're explaining it to a five-year-old (see `CLAUDE.md`). People see it in the **What's new** window the first time they open the updated app. (The tests fail if you forget.)
3. Commit and push to `main`.

GitHub then tests the app, builds it, and publishes the new release by itself. Everyone's installed app picks it up within a few hours, or the next time they open it.

Good to know:

- Pushing to `main` **without** changing the version builds and tests the app but doesn't release anything.
- Updates only work while this repository is **public**, because the app downloads updates without logging in.

### Sign in with Google

The **Sign in with Google** button only appears when the app is built with a Google "client ID". It is not in the code. Without it the app still works, with the App Password way only.

One-time setup in the [Google Cloud console](https://console.cloud.google.com/):

1. Make a project and turn on the **Gmail API**.
2. Set up the consent screen (Google Auth Platform). Add these scopes: `https://www.googleapis.com/auth/gmail.send`, `openid` and `https://www.googleapis.com/auth/userinfo.email`. `gmail.send` is a "sensitive" scope, so Google must verify the app before everyone can use it. Until then only the test users you list can sign in, and their sign-in ends every 7 days.
3. Create an OAuth client of type **Desktop app**. Google shows a client ID and a client secret.

Where the two values go:

- **Released builds:** add them as repository secrets named `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` (GitHub → Settings → Secrets and variables → Actions). The build writes them into `google-oauth.config.json`, which is packed inside the app.
- **On your own computer:** copy `google-oauth.config.example.json` to `google-oauth.config.json` and fill it in, or set environment variables with the same two names. The real file is git-ignored. Never commit it.

About the client secret: Google's sign-in for desktop apps asks for it, but Google does not treat it as a real secret for installed apps, because anyone can dig it out of an installed program. The sign-in is protected by PKCE instead. It is still kept out of this public repository.

The privacy policy link on the Email settings page is a placeholder (`PRIVACY_POLICY_URL` in `src/core/googleConfig.js`) and stays hidden until a real address is put there.

### Working on the code

```bash
npm install        # one-time setup
npm start          # run the app
npm test           # run the automated checks (uses made-up data)
npm run dist       # build the Windows installer (run this on Windows)
```

| File | What it handles |
|---|---|
| `src/core/pdfParser.js` | Reads the route sheet PDF and checks that the numbers add up |
| `src/core/tableParsers.js` | Reads the Associate Data and Routes files |
| `src/core/matcher.js` | Decides who gets each sheet, and explains why not |
| `src/core/emailRender.js`, `src/core/exporter.js` | Builds the email, Outlook drafts and single-page PDFs |
| `src/core/mailer.js` | Sends emails with an App Password (Gmail or any SMTP server) |
| `src/core/googleAuth.js`, `src/core/gmailApi.js`, `src/core/googleConfig.js` | Sign in with Google, and sending through Gmail once signed in |
| `src/core/service.js`, `src/core/store.js` | Saves each day's work and your choices |
| `src/core/display.js` | Text size and contrast choices |
| `src/renderer/` | The screens you click on (the **How to use** page text is in `app.js`) |

**Never commit real driver or route files.** `.gitignore` already blocks the usual export file names.

## License

[MIT](LICENSE). You're free to use, copy and change the app. It comes with no warranty: you use it at your own risk.
