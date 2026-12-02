# Social posts: automatic Facebook and Instagram posting

Every Thursday this Google Apps Script plans next week's posts for Kritika's
Facebook Page and Instagram and emails them to her for review. Each post gets
an AI-written caption (Groq, free tier) and a branded image. Once she sets a
post to **Approved**, it publishes at its scheduled time. **Nothing is posted
without her approval.**

It costs nothing to run. It uses Groq's free tier, Google Apps Script, Google
Slides and Meta's Graph API. Meta doesn't review apps that only post to their
owner's own Page.

## What gets posted

Three posts a week by default (change this in the Settings tab):

| Day | Type   | Content |
|-----|--------|---------|
| Mon | Tip    | An AI tip on a branded card. Topics rotate through the Topics tab. |
| Wed | Home   | A new listing, else a new blog post, else a past sale (sold prices are never shown). |
| Fri | Review | A client review from the website. Each review is reused at most every 4 months. |

If there's nothing new for a Home or Review day, that day gets a tip instead.
All content comes from the website's Firestore data, so a new listing or blog
post added there gets picked up automatically.

## Built-in safeguards

- **Approval first.** Only rows set to Approved are posted. A post approved
  more than 2 days after its time is skipped, so stale content never goes out.
- **Fair housing.**
  - The AI is told to describe homes, never people, and not to invent prices,
    rates, statistics or neighborhood claims.
  - Steering phrases ("perfect for young families", "safe neighborhood",
    "great schools"…) block a post until they are reworded.
  - Religion, national-origin and disability words are flagged for a second
    look.
  - A client's own review text is flagged but never blocked.
- **Georgia advertising rules (GREC 520-1-.09).**
  - Every post names Main Street Realty Group.
  - Posts about a specific home show the brokerage's name and phone number,
    at least as prominently as Kritika's name.
  - Home posts wait until the brokerage phone is filled in.
  - Right before posting, each home is checked again on the website. If its
    status or price changed since the draft, the post stops.
- **Secrets.** Keys and tokens live only in Script properties. They are never
  stored in this code, the sheet or emails, and are stripped out of any error
  messages.

## Setup (one time, about 45 minutes)

Do all of this signed in as **realestatefordreamers@gmail.com**, the same
account as the lead-email script.

### 1. Instagram and Facebook Page

The Instagram account must be a **Professional** account (Business or
Creator) and must be linked to the Facebook Page.

- In Instagram, go to **Settings → Account type and tools**. Switch to a
  professional account if needed.
- In Meta **Accounts Center**, or in the Page's settings under **Linked
  accounts**, connect the Page and Instagram.

The person who does step 5 needs full control of the Page.

### 2. Create the sheet and the script

1. Go to [sheets.new](https://sheets.new) and name the spreadsheet **Social posts**.
2. Open **Extensions → Apps Script**. Name the project **Social posts**.
3. Under **Project Settings** (gear icon), tick **Show "appsscript.json"
   manifest file in editor**.
4. Back in the **Editor**, replace the contents of `appsscript.json` with
   [appsscript.json](appsscript.json).
5. Replace the contents of `Code.gs` with [Config.gs](Config.gs), then rename
   that file to `Config`.
6. Use **+ → Script** to add four more files: `Setup`, `Drafts`, `Cards` and
   `Publish`. Paste in the matching `.gs` file from this folder.
7. Save.

### 3. Groq key and first run

1. Under **Project Settings → Script properties**, add `GROQ_API_KEY`. You can
   reuse the lead script's Groq key or create one at
   [console.groq.com](https://console.groq.com/keys).
2. In the editor, select **`setup`** in the function list and click **Run**.
   - Approve the permissions. Google warns that the app isn't verified because
     it's your own script: click **Advanced → Go to Social posts**.
   - Setup creates the Posts, Topics and Settings tabs.
   - It creates a **Social posts** folder in Drive with the card designs
     (a Google Slides file) and an Images folder.
   - It creates the two automatic triggers.
   - If it stops and says the designs file needs a 4:5 page, follow the
     message (File → Page setup → Custom → 1080 x 1350 pixels) and run
     `setup` again.
3. Reload the spreadsheet. A **Social posts** menu appears.

### 4. Settings and a look at the cards

1. In the **Settings** tab, fill in **Brokerage phone** (Main Street Realty
   Group's office number). Change the days, time or hashtags if you like.
2. Choose **Social posts → Make sample cards**. Open the links and check the
   images.
3. To change the look, edit the **Social post designs** Slides file. You can
   change colours, fonts and positions freely. Keep the `{{PLACEHOLDER}}` texts
   and the first line of each slide's speaker notes (`card:tip` and so on).

### 5. Connect Facebook and Instagram

1. Go to [developers.facebook.com](https://developers.facebook.com/apps),
   signed in with a Facebook account that has full control of the Page.
2. Choose **My Apps → Create app**.
   - Name it something like *RFD social posts*.
   - Add the use case **Manage everything on your Page**.
   - Add the use case **Manage messaging & content on Instagram**. In that use
     case choose **Customize** and then **API setup with Facebook login**.
   - A business portfolio is optional. Skip it if asked.
   - Leave the app in **Development** mode. Don't submit it for review. It only
     needs to post to your own Page.
3. Open **App settings → Basic** and copy the **App ID** and **App secret**.
4. Open the [Graph API Explorer](https://developers.facebook.com/tools/explorer).
   1. Pick your app at the top right, and pick **User Token**.
   2. Add these permissions: `pages_show_list`, `pages_read_engagement`,
      `pages_manage_posts`, `business_management`, `instagram_basic` and
      `instagram_content_publish`.
   3. Click **Generate Access Token**. In the popup, select the Real Estate for
      Dreamers Page and Instagram account.
   4. Copy the token.
5. In Apps Script **Script properties**, add `META_APP_ID`, `META_APP_SECRET`
   and `META_USER_TOKEN`.
6. Run **`connectMeta`** within the hour, because the copied token is
   short-lived.
   - It swaps that token for a Page token that doesn't expire.
   - It then deletes the short-lived token and the app secret from Script
     properties.
   - If you manage several Pages, add `META_PAGE_NAME` with the Page's exact
     name and run it again.
7. Choose **Social posts → Check setup**. Everything should show ✅.

### 6. First post

1. Choose **Social posts → Make drafts now**. Rows appear in the Posts tab,
   and an email arrives with previews.
2. Set one row to **Approved**, click a cell in that row, and choose **Social
   posts → Post selected row now**.
3. Check that it shows up on both Facebook and Instagram. The links are in the
   row.

## Everyday use (for Kritika)

- **Thursday:** an email lists next week's posts with their images.
- **To approve:** open the sheet and edit the **Caption** or **Hashtags** if
  you like, then set **Status** to **Approved**. It posts at **Post at**. Rows
  left as Draft are never posted.
- **To change the picture text:** edit **Card text**, then choose **Social
  posts → Re-make image for selected row**.
- **To post your own photo:** add a row.
  - **Post at:** when to post.
  - **Status:** Approved.
  - **Type:** Custom.
  - **Image:** a Google Drive link to a photo, square or 4:5 portrait.
  - **Caption:** your text.
- **Added automatically when posting:** your name, the brokerage, the website
  link (Facebook) or "Link in bio" (Instagram), and the hashtags.
- **If a post fails:** you get an email, and the reason is in **Notes**. Fix
  it and set **Status** to **Approved** again. Only the platform that failed
  is retried.
- **To take a break:** set **Paused** to **Yes** in the Settings tab.
- **To add tip ideas:** add rows at the bottom of the **Topics** tab.

Video (Reels) and replies to comments and messages are still done in the
Instagram and Facebook apps.

## Troubleshooting

- **"Reconnect Facebook and Instagram" / error #190.** The Page token stops
  working if the account that connected it changes its Facebook password or
  loses access to the Page. Repeat step 5, items 4 to 7.
- **Instagram "aspect ratio".** Instagram accepts shapes from 4:5 portrait to
  1.91:1 landscape. Crop the photo and approve the row again.
- **A row stuck on "Posting".** The run was cut off partway. Check Facebook and
  Instagram, paste any post links that are missing into the row, then set
  **Status** to **Approved**. Platforms that already have a link are skipped.
- **"Couldn't make the image".** The reason is in Notes. Usually the photo
  couldn't be downloaded, or a slide is missing from the designs file. Run
  `setup` again to add it back.
- **Meta API version.** `GRAPH_URL` in `Config.gs` uses v25.0, which Meta
  supports until about mid-2028. Raise it to a newer version before then.

## Development

The `.gs` files are the source of truth. After changing them, paste them into
the Apps Script project again. Tests run the scripts in a Node sandbox:

```
npm run test:apps-script
```
