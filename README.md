# Telegram Training Bot

A Telegram bot for managing training courses with daily videos, progress tracking, and interactive features.

## Course Configuration

Courses are configured using a clean structure that separates configuration logic from message content.

### File Structure

Each course has two files:
- **Config file** (`src/courses/[course-name].ts`) - Course structure and settings
- **Messages file** (`src/courses/messages/[course-name].json`) - All text content

### Example: Basic Course Setup

#### 1. Create Messages File (`src/courses/messages/my-course.json`)

```json
{
  "welcome": "Привіт! 💙\n\nЛаскаво просимо до курсу!",
  "days": {
    "1": {
      "videoTitle": "🎬 День 1: Вступ",
      "videoDescription": "Сьогодні починаємо наш курс! 🚀",
      "motivationMessage": "Ти зробив перший крок! 💪"
    },
    "2": {
      "videoTitle": "🎬 День 2: Основні вправи",
      "videoDescription": "Сьогодні вивчаємо <b>основні вправи</b> для початківців.",
      "motivationMessage": "Продовжуй у тому ж темпі! 🌟"
    }
  }
}
```

#### 2. Create Type Definition (`src/courses/messages/my-course.d.ts`)

```typescript
export interface DayMessages {
  videoTitle: string;
  videoDescription: string;
  motivationMessage: string;
  difficultyChoice?: {
    message: string;
    easyButtonText: string;
    hardButtonText: string;
  };
}

export interface CourseMessages {
  welcome: string;
  days: {
    [key: string]: DayMessages;
  };
}

declare const messages: CourseMessages;
export default messages;
```

#### 3. Create Config File (`src/courses/my-course.ts`)

```typescript
import { CourseStaticConfig } from '../types';
import messages from './messages/my-course.json';
import type { CourseMessages } from './messages/my-course';

const typedMessages = messages as CourseMessages;

export const myCourse: CourseStaticConfig = {
  slug: 'my-course',
  title: 'Мій курс',
  welcome: typedMessages.welcome,
  dailyTime: '19:00',
  trackLessonCompletion: true,
  motivation: {
    time: '09:00',
    defaultMessages: [],
  },
  days: [
    {
      day: 1,
      videoTitle: typedMessages.days['1'].videoTitle,
      videoDescription: typedMessages.days['1'].videoDescription,
      motivationMessage: typedMessages.days['1'].motivationMessage,
      autoSend: false, // Day 1 sent manually via button
    },
    {
      day: 2,
      videoTitle: typedMessages.days['2'].videoTitle,
      videoDescription: typedMessages.days['2'].videoDescription,
      motivationMessage: typedMessages.days['2'].motivationMessage,
    },
  ],
};
```

#### 4. Register Course (`src/config.ts`)

```typescript
import { myCourse } from './courses/my-course';

export const COURSES: CourseStaticConfig[] = [myCourse];
```

## Features

### HTML Formatting in Messages

You can use HTML tags in your messages for formatting:

```json
{
  "days": {
    "2": {
      "videoDescription": "Сьогодні ми працюємо з <b>плечовим суглобом</b> та <b>лопатками</b> — це ключ до легкої постави.",
      "motivationMessage": "Твій рух має <i>значення</i> 🌱"
    }
  }
}
```

**Supported HTML tags:**
- `<b>bold</b>` or `<strong>bold</strong>`
- `<i>italic</i>` or `<em>italic</em>`
- `<u>underline</u>`
- `<s>strikethrough</s>`
- `<code>monospace</code>`
- `<a href="url">link</a>`

### Difficulty Choice (Easy/Hard Videos)

Allow users to choose difficulty level before receiving video:

**Messages JSON:**
```json
{
  "days": {
    "4": {
      "videoTitle": "🎬 День 4: Складні вправи",
      "videoDescription": "",
      "motivationMessage": "Обери свій рівень!",
      "difficultyChoice": {
        "message": "<b>Сьогодні ми розділимо наше тренування за двома рівнями:</b>\n\n<b>1. Базовий рівень 🌿</b>\n\nПідійде тим, в кого під час тестових вправ відчувався дискомфорт.\n\n<b>2. Просунутий рівень 🔥</b>\n\nДля тих, хто виконував тестові вправи з легкістю.\n\n<b>Обери свій рівень 👇</b>",
        "easyButtonText": "Базовий рівень",
        "hardButtonText": "Просунутий рівень"
      }
    }
  }
}
```

**Config file:**
```typescript
{
  day: 4,
  videoTitle: typedMessages.days['4'].videoTitle,
  videoDescription: typedMessages.days['4'].videoDescription,
  motivationMessage: typedMessages.days['4'].motivationMessage,
  difficultyChoice: {
    message: typedMessages.days['4'].difficultyChoice!.message,
    easyButtonText: typedMessages.days['4'].difficultyChoice!.easyButtonText,
    hardButtonText: typedMessages.days['4'].difficultyChoice!.hardButtonText,
    easyVideoId: 13, // Video ID from database (use /listvideos to get ID)
    hardVideoId: 14, // Video ID from database
    easyVideoThumbnailFileId: 'AgACAgIAAxkB...', // Optional: thumbnail for easy video
    hardVideoThumbnailFileId: 'AgACAgIAAxkB...', // Optional: thumbnail for hard video
  },
}
```

**Steps:**
1. Add reference videos using `/addref <file_id>` command
2. Get video IDs using `/listvideos` command
3. Use those IDs in `easyVideoId` and `hardVideoId`

### Custom Buttons

Add custom buttons for extra videos, messages, or URLs:

**Config file:**
```typescript
{
  day: 2,
  videoTitle: typedMessages.days['2'].videoTitle,
  videoDescription: typedMessages.days['2'].videoDescription,
  motivationMessage: typedMessages.days['2'].motivationMessage,
  customButtons: [
    {
      id: 'extra_video',
      text: '📹 Додаткове відео',
      action: {
        type: 'video',
        videoFileId: 'BAACAgIAAxkBAAIB...', // Get from /addvideo command
        message: 'Ось додаткове відео з детальними поясненнями!', // Optional message after video
      },
      oneTime: true, // Button disappears after first use
    },
    {
      id: 'help_message',
      text: '❓ Допомога',
      action: {
        type: 'message',
        text: 'Якщо виникли питання, зверніться до підтримки!',
      },
    },
    {
      id: 'resource_link',
      text: '🔗 Ресурси',
      action: {
        type: 'url',
        url: 'https://example.com/resources',
      },
    },
  ],
}
```

### Course Settings

```typescript
export const myCourse: CourseStaticConfig = {
  slug: 'my-course',                    // Unique identifier
  title: 'Мій курс',                    // Display name
  welcome: typedMessages.welcome,       // Welcome message from JSON
  dailyTime: '19:00',                   // When to send daily videos (HH:MM)
  trackLessonCompletion: true,          // Show "Виконано!" button (default: true)
  motivation: {
    time: '09:00',                      // When to send motivation messages (HH:MM)
    defaultMessages: [],                // Fallback messages if day doesn't have one
  },
  days: [/* day configs */],
};
```

### Day Configuration Options

```typescript
{
  day: 1,                               // Day number (1-based)
  videoTitle: typedMessages.days['1'].videoTitle,
  videoDescription: typedMessages.days['1'].videoDescription,
  motivationMessage: typedMessages.days['1'].motivationMessage,
  autoSend: false,                     // Don't auto-send (default: true)
  customButtons: [/* buttons */],       // Custom buttons for this day
  difficultyChoice: { /* choice */ },   // Easy/hard video choice
}
```

## Admin Commands

### Video Management

```bash
# Add daily video for a day
/addvideo 1 BAACAgIAAxkBAAIB...

# Add reference video (for easy/hard options)
/addref BAACAgIAAxkBAAIB...

# List all videos with IDs
/listvideos

# Delete video for a day
/delvideo 1

# Broadcast video to all users
/sendvideo BAACAgIAAxkBAAIB...

# Get file_id for video (send video to bot)
# Bot will reply with file_id
```

### Course Management

```bash
# List all courses
/courses

# Set current course context
/setcourse my-course

# Show current course
/context

# Sync courses from config
/synccourses
```

### User Management

```bash
# List users
/listusers

# Remove user from course
/removeuser 123456789

# Send specific day to user
/sendday 123456789 5
```

### Access Codes

```bash
# Generate access code
/genaccess

# Generate access code with expiration (7 days)
/genaccess 7
```

## Monitoring

`HEALTHCHECK_BOT_URL` (optional) is the ping URL of a [Healthchecks.io](https://healthchecks.io) check. The bot pings it a minute after the start and then every 5 minutes, but only when:

- the database answers `SELECT 1` within 5 s;
- the scheduler loop (lessons, delayed messages) and, when the platform link is on, the platform sync loop have finished a tick within the last 10 minutes.

Otherwise nothing is sent, the reason is logged (`[healthcheck] no ping: …`, `[healthcheck:database] …`), and Healthchecks raises the alarm. A failed ping never affects the bot. Without the variable the check is off.

Settings of the check: period 5 minutes, grace 10 minutes. Set the variable only on the production service: a test bot with the same URL would hide that production is down.

## Erasing a person (`forget`)

When a member asks the platform to erase her data, the platform queues a `forget` command: `{ kind: 'forget', enrollmentId: null, recipientRef: '<Telegram id>', payload: {} }`. The bot deletes everything it holds about that Telegram account in one transaction and answers `applied` (also when it knew nothing about her): `users` with her courses, progress and delivery ledger, `platform_enrollments`, delayed messages, unsent and sent platform events, `admin_context`. A used access code stays used, without the link to her. She gets no message. If she opens the bot again, she is a new person.

Deploy this bot version before the platform one that sends `forget`: an older bot rejects the command as `unknown_kind` and never retries it.

Not covered: messages already in Telegram chats, Railway logs (they hold no names) and database backups.

`/deleteuser` is for testing: it frees the access code and leaves platform rows.

## Project Structure

```
src/
├── index.ts                 # Boot: DB → bot.catch → scheduler → Telegraf long polling
├── botErrors.ts             # bot.catch: log update type/id only, answer the button
├── logging.ts               # logError/logWarn without personal data
├── healthcheck.ts           # Healthchecks.io ping while the bot is really alive
├── config.ts                # Env + COURSES registry
├── messages.ts              # Shared UA copy
├── middleware.ts            # Pass-through guard (admin cmds use adminGuard)
├── scheduler/               # 30 s tick: daily lesson/motivation (ledger, catch-up), delayed messages
├── delivery/                # safeSend (403/429/retry), protect_content for paid material
├── db.ts / db/migrations.ts # Postgres schema + migrations
├── types.ts
├── courses/                 # Static course configs + JSON messages
│   ├── 1_healthy-joints.ts
│   └── messages/
├── commands.ts              # registerCommands wiring
├── commands/
│   ├── user/                # /start, /redeem, lessons, difficulty, review
│   │   └── utils/           # startRoute, enroll helpers, site/paid/IG
│   ├── admin/               # access codes, users, courses
│   ├── videos.ts
│   └── misc.ts              # /senddaily
└── services/                # video / course day math / lessons / notify
```

Докладніше: [`docs/bot-structure-audit.md`](docs/bot-structure-audit.md), надійність розсилок — [`docs/reliability.md`](docs/reliability.md).

### Як додати курс (коротко)

1. `src/courses/messages/<slug>.json` (+ `.d.ts`) — тексти.
2. `src/courses/<slug>.ts` — `CourseStaticConfig` (дні, `dailyTime`, siteVisitor, Instagram…).
3. Додати експорт у `COURSES` у `src/config.ts`.
4. Після деплою: адмін `/synccourses`, `/setcourse <slug>`, `/addvideo` / `/addref`.
5. Deep links: `site-<slug>`, `paid-<slug>`, `instagram-<slug>`, або `/genaccess`.

**Не чіпати:** `setWebhook` (лише long polling); курси лишаються в боті, не в platform `/me`.

## Benefits of This Structure

✅ **Clean separation** - Configuration logic separate from content  
✅ **Easy editing** - All messages in one JSON file  
✅ **HTML formatting** - Rich text support with HTML tags  
✅ **Type safety** - Full TypeScript support  
✅ **Scalable** - Easy to add more courses  
✅ **Maintainable** - Clear structure and organization

