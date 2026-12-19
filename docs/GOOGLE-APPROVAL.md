# Getting Google's approval for "Sign in with Google"

Google has to approve the app before more than 100 people can use **Sign in with Google**. Until then, users see an "unverified app" warning. Approval is free and takes up to about 10 business days once it's submitted.

The app only asks to **send** email. Google calls that a "sensitive" permission, so there's **no paid yearly security review**. That review is only needed for apps that read email.

Work through the steps in order. Steps marked **(Claude)** are ones Claude can do for you.

---

## 1. Get a web address of your own

Google won't accept a free `something.vercel.app` address. You need a real domain.

- [ ] Pick and buy a domain, about $10–15 a year. Examples: `routesheetdistributor.com`, `routesheets.app`. You can buy it in Vercel under **Domains**.
- [x] Support email for the website: **support@deliverytrainer.com**. It forwards to your Gmail through ImprovMX.
- [ ] On Google's sign-in screen, the support email must be your own Google account or a Google Group you manage. A forwarding address won't work there.

## 2. Put the website online (Claude)

The pages are in the `website` folder: a home page, a privacy policy and terms of use.

- [x] Fill in the support email and today's date in the pages.
- [x] Create a Vercel project that serves the `website` folder (project "route-sheets-site" on the delivery-trainer team).
- [x] Connect it to routesheets.deliverytrainer.com.
- [x] Check these three pages open for anyone, without signing in:
  - `https://routesheets.deliverytrainer.com/`
  - `https://routesheets.deliverytrainer.com/privacy`
  - `https://routesheets.deliverytrainer.com/terms`

## 3. Prove to Google that you own the domain

- [ ] Go to [Google Search Console](https://search.google.com/search-console) and sign in with the Google account that will own the app.
- [ ] Click **Add property** and choose **Domain**, not "URL prefix". Type your domain.
- [ ] Google shows a line of text, called a TXT record. Add it in Vercel under **Domains**, then your domain, then **DNS records**. Claude can add it for you.
- [ ] Back in Search Console, click **Verify**.

## 4. Set up the app in Google Cloud

Use the same Google account as in step 3.

- [ ] Open [console.cloud.google.com](https://console.cloud.google.com) and create a project called **Route Sheet Distributor**.
- [ ] Go to **APIs & Services**, then **Library**. Turn on the **Gmail API**.
- [ ] Go to **Google Auth Platform**, then **Branding**. Fill in:

  | Field | What to enter |
  |---|---|
  | App name | Route Sheet Distributor |
  | User support email | your Gmail, or a Google Group you manage |
  | App logo | `website/icon.png`. Optional, but adding a logo means Google checks the brand too, which can add a few days. |
  | App home page | `https://routesheets.deliverytrainer.com/` |
  | Privacy policy link | `https://routesheets.deliverytrainer.com/privacy` |
  | Terms of service link | `https://routesheets.deliverytrainer.com/terms` |
  | Authorized domains | `YOUR-DOMAIN` |
  | Developer contact email | your email |

- [ ] Go to **Audience** and choose **External**. While testing, add your own Gmail under **Test users**.
- [ ] Go to **Data Access**, then **Add or remove scopes**. Pick exactly these three, and nothing else:
  - `.../auth/gmail.send` (send email on your behalf)
  - `openid`
  - `.../auth/userinfo.email`
- [ ] Go to **Clients**, then **Create client**. Choose **Desktop app** and name it "Route Sheet Distributor for Windows". Send the Client ID to Claude, who builds it into the app.
- [ ] Delete any other test clients in this project. Google asks for that before approving.

## 5. Build and test the sign-in in the app (Claude)

- [ ] Claude adds **Sign in with Google** to **Email settings**, using the Client ID from step 4.
- [ ] You test it with your own Gmail, listed as a test user, and send yourself a test email.

## 6. Record the demo video

Google wants a short screen recording, 2–3 minutes, in English. It must show:

- [ ] Opening the app and going to **Email settings**.
- [ ] Clicking **Sign in with Google**.
- [ ] The browser address bar, zoomed in so the long `client_id=...` part is readable.
- [ ] Google's sign-in screen showing **Route Sheet Distributor**, and clicking **Allow**.
- [ ] Back in the app, loading a route sheet and sending one route sheet email.
- [ ] That email arriving in an inbox, for example a second Gmail of yours.

Upload it to YouTube as **Unlisted** and copy the link.

## 7. Submit

- [ ] In **Google Auth Platform**, then **Audience**, click **Publish app**, then **Prepare for verification**.
- [ ] Paste this as the reason for `gmail.send`:

  > Route Sheet Distributor is a Windows desktop app used by delivery dispatchers. Each morning it splits the day's route sheet PDF into one page per driver and emails each driver their own route sheet with the PDF page attached. The gmail.send scope is used only to send those emails from the dispatcher's own Gmail account, after the dispatcher reviews them and clicks Send, so that drivers see a familiar sender and can reply to the dispatcher. The app never reads, searches, or deletes mail. A narrower scope is not possible: gmail.send is the narrowest scope that allows sending email, and we deliberately avoid the broader mail.google.com scope used for SMTP. Tokens are stored encrypted only on the user's own computer and are never sent to any server we run.

- [ ] Paste the YouTube link.
- [ ] Submit, then watch your support email inbox. Google's review team often emails questions, and replying fast keeps things moving.

## While you wait

People can already use the app, with these limits:

- At most 100 people ever, counting every account that signs in.
- Each one sees a "Google hasn't verified this app" warning and has to click **Advanced**, then **Go to Route Sheet Distributor**.
- Until you click **Publish app** in step 7, sign-ins expire every 7 days.

Everyone can keep using the App Password the old way until approval comes through.

## Sources

- [Sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
- [Verification FAQ, including the 100-user limit](https://support.google.com/cloud/answer/13463817)
- [Why a vercel.app address isn't accepted](https://discuss.google.dev/t/oauth-branding-verification-stuck-home-page-url-not-registered-despite-search-console-verification-vercel-app/396107)
