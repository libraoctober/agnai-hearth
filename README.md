# Agnai Hearth

Your own [Agnai](https://github.com/agnaistic/agnai) at home: roleplay with AI characters, or just talk to an AI,
from any phone, tablet or computer in the house. It runs on your Windows or Linux computer, and your characters
and chats stay there.

**[Download the latest version](https://github.com/libraoctober/agnai-hearth/releases/latest)**: extract it and start it. There is nothing else to
install. You bring an API key for an AI service, such as DeepSeek, OpenAI or OpenRouter.

> [!NOTE]
> This is an **unofficial, modified version** of [Agnaistic](https://github.com/agnaistic/agnai), first changed on 31 December 2026. It is not
> affiliated with or supported by the Agnai developers. Please report problems [here](https://github.com/libraoctober/agnai-hearth/issues), and not
> to them.

![AI Chat, with a list of conversations next to an answer with a table and code](selfhost/docs/ai-chat.png)

## What is different from Agnai

### Nothing to install

One folder contains everything. There is no separate database, and no Node.js, Git or Docker to set up. It works
on Windows and Linux, including the Raspberry Pi with a 64-bit system. Your data is in one `data` folder, with a
backup and restore tool.

### AI Chat

Talk to your AI service directly, without a character, like on the DeepSeek or Gemini website. Conversations are
saved separately, without a message limit, and you can pin the important ones to the top. [More about AI Chat](#using-ai-chat)

With DeepSeek, it can also **search the web** and link to the pages it used.

![An answer with a price table, numbered links in the text and a list of sources](selfhost/docs/search.png)

### Character folders

Sort characters by world, fandom or anything else. Folders can contain other folders, and you can drag characters
between them.

![A list of character folders next to the characters in one of them](selfhost/docs/folders.png)

### Bulk actions

Select many characters to delete, archive, download or move them at once.

![Selected character cards, with buttons to delete, archive, move and download them](selfhost/docs/bulk.png)

### Response hint

The box above the message field steers the next reply without becoming part of the story. It is on by default, and
works with every prompt template.

![A roleplay chat with a response hint above the message field](selfhost/docs/hint.png)

### The same on your phone

Open the address of your computer in the phone's browser and log in. Everything is synchronized while you chat.

<img src="selfhost/docs/phone.png" alt="AI Chat and character folders on a phone" width="640">

It is also **faster**: lists load small pictures instead of full-size cards, and long chats do less work.

_The characters and answers in these pictures are made-up examples._

## Before you install

You need:

1. **A PC with 64-bit Windows 10 or 11**, or [64-bit Linux](#install-on-linux).
2. **About 170 MB (Windows) or 220 MB (Linux) of free disk space**, plus room for your pictures and backups.
3. **Access to an AI service.** Agnai is only the chat app. Most services, such as DeepSeek, OpenAI or
   OpenRouter, need an API key from their website, and most charge for use.

## Install on Windows

1. Download `agnai-hearth-1.0.0-windows.zip` from the
   [latest release](https://github.com/libraoctober/agnai-hearth/releases/latest).
2. Right-click the ZIP and choose **Extract All**. Do not run it from inside the ZIP.
3. Move the extracted `Agnai` folder somewhere permanent, such as `C:\Agnai`. Avoid OneDrive folders and
   `Program Files`.
4. Double-click **Start Agnai.bat**. If Windows shows a blue "Windows protected your PC" window, that is
   because the file is not signed. Click **More info**, then **Run anyway**, if you trust where you got it.
5. If the Windows firewall asks about Node.js, allow **private networks**.
6. The window shows your addresses, username and password. **Write the password down.**

Keep the window open while you use Agnai. Press `Ctrl+C` in it to stop.

## Install on Linux

Choose the download for your computer:

| Download             | For                                                                           |
| -------------------- | ----------------------------------------------------------------------------- |
| `linux-x64.tar.gz`   | A normal PC, with an Intel or AMD processor                                   |
| `linux-arm64.tar.gz` | A Raspberry Pi 3, 4, 5 or Zero 2 W with a **64-bit** system, and similar ones |

You need glibc 2.28 or newer, which includes Ubuntu 20.04, Debian 10, Raspberry Pi OS (64-bit) and anything
newer. Alpine Linux and 32-bit systems are not supported. If you are not sure which one you have, run `uname -m`:
`x86_64` is the first download and `aarch64` is the second.

1. Open a terminal in your home folder and extract the download. This creates an `Agnai` folder:

   ```sh
   tar -xzf agnai-hearth-1.0.0-linux-x64.tar.gz
   ```

2. Start it. Do not use `sudo`:

   ```sh
   cd Agnai
   ./start-agnai.sh
   ```

3. The terminal shows your addresses, username and password. **Write the password down.**
4. If you use a firewall, allow the port for your home network, for example with
   `sudo ufw allow from 192.168.0.0/16 to any port 3001 proto tcp`.

Keep the terminal open while you use Agnai. Press `Ctrl+C` in it to stop.

Everything else in this guide is the same, with these scripts instead of the `.bat` files:

| Task    | Command                             |
| ------- | ----------------------------------- |
| Start   | `./start-agnai.sh`                  |
| Backup  | `./backup-agnai.sh`                 |
| Restore | `./restore-agnai.sh backups/<date>` |

**Moving from Windows:** close Agnai on Windows, then copy its `data` folder into the new `Agnai`
folder before the first start.

## First steps

1. Open `http://localhost:3001` on the PC and log in.
2. Change your password: click your name at the top of the menu, then **Change Password**.
3. Add your AI service: click **+** next to **Presets**, then the blue **Legacy: Horde** button, then
   **New**. Choose your provider, paste your API key and click **Create**. Then choose a model, give the
   preset a name and click **Save**.
4. Add characters with **Characters**, then **Import**. You can choose many card files at once.

## Using AI Chat

Open **AI Chat** in the menu, or the **AI Chat** tab at the top of **Chats**.

- Every conversation is saved separately, and appears on all your devices.
- The preset below the message box decides which AI service and model is used. The roleplay prompts of the
  preset are not used here.
- There is no limit on the number of messages. Agnai doesn't limit the length of answers from online
  services either, except for Claude, which requires a limit. If an answer is cut off by the service's own
  maximum, click **Continue writing**.
- Pin the conversations you use most, to keep them at the top of the list.
- **Think** asks the model to reason before it answers, if the model supports it.
- **Search** looks things up on the web, and lists the pages it used under the answer. It is shown for presets
  that connect directly to DeepSeek. `deepseek-flash` answers while it is on, even if the preset has another
  model, because DeepSeek offers web search only with that one. The pages it reads count as normal token usage.
  With **Think** turned on too, it searches more thoroughly, which takes longer and costs more.
- You can attach pictures, for models that can see them, such as `deepseek-flash`.
- You can edit a question, or get another answer. Earlier versions are kept, and you can switch between them.
- The bin under a message deletes only that message. The rest of the conversation stays.
- The gear at the top right has the conversation's name and your own instructions for the AI.

Long conversations cost more, because the AI service receives the conversation again with every question.
Agnai sends up to about 100,000 tokens and leaves out the oldest messages beyond that. Mathematical formulas
are shown as plain text.

## Use it on your phone

1. Connect the phone to the same Wi-Fi or router as the PC.
2. Open the address shown under "On other devices", such as `http://192.168.0.10:3001`. Type `http://`, not
   `https://`.
3. **Log in with the same account.** Without logging in, chats stay in that browser and are not shared.

The PC must be on, with Agnai running.

## Your data and backups

| Location             | Contents                                               |
| -------------------- | ------------------------------------------------------ |
| `data\agnai.db`      | Characters, chats, presets and settings                |
| `data\images`        | Pictures                                               |
| `data\settings.json` | Port, and the username and password of the first start |
| `backups\<date>`     | Backups, with readable JSON files                      |

To make a backup, run **Backup Agnai.bat**. To restore one, close Agnai and drag the backup's folder onto
**Restore Agnai.bat**. Your current data is backed up first.

**Never share your `data` or `backups` folder.** They contain your chats and API keys.

## Update

1. Run **Backup Agnai.bat**, then close Agnai.
2. Delete the `app` folder, and copy the contents of the new `Agnai` folder over your current one. The ZIP has
   no `data` or `backups` folder, so yours are kept.

## Something is wrong

- **The phone can't open the address.** Check that both devices are on the same network and that it is not a
  guest Wi-Fi. In Windows, set the network to **Private** and allow Node.js in **Allow an app through
  Windows Firewall**. If the window lists several addresses, try each one.
- **Port 3001 is in use.** Agnai, or an older version of it, may already be open in another window. Otherwise,
  change `port` in `data\settings.json`.
- **The phone's address stopped working.** Your router may have given the PC a new address. Look at the Agnai
  window again, or reserve an address for the PC in the router's settings.
- **The microphone or camera doesn't work on the phone.** Browsers only allow them on `https` or `localhost`.

## Security

This is made for a home network that you trust. It uses plain `http`, and anyone on the network can open the
page and register an account of their own. **Do not forward the port on your router or put it on the internet.**

## Build it yourself

This is only needed if you want to change the code. Download this repository, or extract `app\dist\source.zip`.
Install [Node.js](https://nodejs.org) 24 or newer, and run:

    npx pnpm@10 install --frozen-lockfile
    node selfhost/build.mjs windows

The result is in the `release` folder. Use `linux-x64` or `linux-arm64` instead of `windows` for the Linux
versions, which have to be built on Linux.

## License and source code

Agnaistic is made by its [contributors](https://github.com/agnaistic/agnai) and licensed under the
[GNU Affero General Public License v3.0](LICENSE.md). This modified version is under the same license, and
comes without any warranty. It includes [Node.js](https://nodejs.org) (`app\node-LICENSE.txt`) and other
open-source packages under their own licenses.

The complete source code is in `app\dist\source.zip`. Every running copy also offers it through the
**Source code** link at the bottom of the menu. If you change and share it, or let others use your copy, the
license requires you to offer them your source code too.
