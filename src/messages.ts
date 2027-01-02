// User-facing messages (UA)

// Access / Auth
export const ACCESS_ERROR = '⚠️ Виникла помилка доступу';
export const ACCESS_DENIED = '🚫 Доступ заборонений';
export const ADMIN_ONLY_ADD = '🚫 Тільки адмін може додавати користувачів';
export const ADMIN_ONLY_LIST = '🚫 Тільки адмін має доступ';

// Onboarding
export const USER_SAVE_ERROR = '⚠️ Помилка при збереженні користувача';

// Day/Training
export const NOT_REGISTERED = '⚠️ Ви ще не зареєстровані. Використайте /start';
export const PROGRAM_COMPLETED = '✅ Ви пройшли всю програму!';
export const dayCaption = (day: number) => `🎥 День ${day}`;

// Admin commands
export const ADDUSER_USAGE = '⚠️ Використай так: /adduser 123456789';
export const ADDUSER_BAD_ID = '⚠️ Некоректний ID користувача';
export const ADDUSER_ERROR = '⚠️ Помилка при додаванні користувача';
export const addUserOk = (id: number) =>
  `✅ Користувача ${id} додано в whitelist`;

export const LIST_ERROR = '⚠️ Помилка при отриманні списку';
export const LIST_EMPTY = '📂 Whitelist порожній';
export const listUsers = (list: string) => `📋 Whitelist:\n${list}`;

// Media upload
export const VIDEO_RECEIVED = '✅ Отримав file_id, перевір консоль';

// Admin commands
export const SEND_DAILY_START = '⏰ Досилаю сьогоднішні відео тим, кому їх ще не надіслано...';
export const SEND_DAILY_ERROR = '⚠️ Помилка при надсиланні щоденніх відео';

export const USERS_ERROR = '⚠️ Помилка при отриманні списку користувачів';
export const USERS_EMPTY = '📂 Немає зареєстрованих користувачів';
export const usersList = (list: string, page: number, totalPages: number, totalUsers: number, searchTerm?: string) => {
  const searchInfo = searchTerm ? `\n🔍 Пошук: "${searchTerm}"` : '';
  const pageInfo = totalPages > 1 ? `\n📄 Сторінка ${page} з ${totalPages}` : '';
  return `👥 Користувачі та їх прогрес (всього: ${totalUsers})${searchInfo}${pageInfo}:\n\n${list}`;
};
export const LISTUSERS_USAGE = '⚠️ Використай так:\n/listusers — список користувачів\n/listusers search <термін> — пошук користувачів\n/listusers page <номер> — перейти на сторінку';

// Video management
export const ADDVIDEO_USAGE = '⚠️ Використай так: /addvideo <день> <file_id>\nПриклад: /addvideo 5 BAACAgI...';
export const ADDREFERENCE_USAGE = '⚠️ Використай так: /addref <file_id>\nПриклад: /addref BAACAgI...\n\nПримітка: Reference відео використовуються для hard/easy опцій. Отримай ID через /listvideos та вкажи easyVideoId/hardVideoId у конфігурації курсу.';
export const ADDVIDEO_ERROR = '⚠️ Помилка при додаванні відео';
export const ADDVIDEO_SUCCESS = (day: number) =>
  `✅ Відео для дня ${day} додано до поточного курсу`;

export const LISTVIDEOS_ERROR = '⚠️ Помилка при отриманні списку відео';
export const LISTVIDEOS_EMPTY = '📂 Немає доданих відео для поточного курсу';
export const listVideos = (list: string) =>
  `🎥 Відео в поточному курсі:\n${list}`;

export const DELVIDEO_USAGE = '⚠️ Використай так: /delvideo <день>';
export const DELVIDEO_ERROR = '⚠️ Помилка при видаленні відео';
export const DELVIDEO_SUCCESS = (day: number) =>
  `✅ Відео для дня ${day} видалено з поточного курсу`;
export const DELVIDEO_NOT_FOUND = (day: number) =>
  `⚠️ Відео для дня ${day} не знайдено в поточному курсі`;

// Get video by DB id (admin receives it)
export const GETVIDEO_USAGE = '⚠️ Використай так: /getvideo <id>\nПриклад: /getvideo 5\n\nID відео можна побачити в /listvideos.';
export const GETVIDEO_NOT_FOUND = (id: number) =>
  `⚠️ Відео з ID ${id} не знайдено в базі даних.`;
export const GETVIDEO_ERROR = '⚠️ Помилка при отриманні відео';
export const GETVIDEO_SUCCESS = (id: number) =>
  `✅ Відео (ID: ${id}) надіслано.`;

// Broadcast
export const SENDVIDEO_USAGE = '⚠️ Використай так: /sendvideo <file_id>';
export const SENDVIDEO_START =
  '📣 Надсилаю відео всім користувачам поточного курсу...';
export const SENDVIDEO_DONE = (count: number) =>
  `✅ Відео надіслано ${count} користувачам поточного курсу`;
export const SENDVIDEO_ERROR = '⚠️ Помилка при розсилці відео';

// Admin help
export const ADMIN_COMMANDS_HELP = `🛠️ Команди адміна:

*Управління курсами:*
/courses — список курсів
/setcourse <slug> — встановити поточний курс (контекст адміна)
/context — показати поточний курс
/synccourses — синхронізувати курси з конфігурації

*Управління користувачами:*
/listusers — список користувачів поточного курсу
/removeuser <telegram_id> — видалити користувача з поточного курсу
/deleteuser <telegram_id> — повністю видалити користувача (з усіх курсів, сайту) — для тесту з нуля
/sendday <telegram_id> <день> — надіслати відео конкретного дня конкретному користувачу

*Управління відео (для поточного курсу):*
/addvideo <день> <file_id> — додати daily відео для дня
/addref <file_id> — додати reference відео (для hard/easy опцій)
/listvideos — список відео в поточному курсі (показує ID для використання в конфігурації)
/getvideo <id> — отримати відео за ID з бази (надсилається тобі)
/delvideo <день> — видалити відео для дня
/sendvideo <file_id> — надіслати відео всім користувачам поточного курсу

*Примітка про типи відео:*
- Daily відео: надсилаються автоматично в день, вказаний в конфігурації курсу
- Reference відео: використовуються лише за ID (для hard/easy опцій). Отримай ID через /listvideos та вкажи easyVideoId/hardVideoId у конфігурації курсу

*Коди доступу:*
/genaccess [expires_days] — згенерувати код доступу для поточного курсу

*Інше:*
/senddaily — дослати сьогоднішнє відео тим, кому його ще не надіслано (повторно не шле)
/importplatform [confirm] — перенести курс і учасниць на платформу (без confirm — пробний запуск)
/helpadmin — показати цю довідку`;

// Access codes
export const GENACCESS_USAGE = '⚠️ Використай: /genaccess [expires_days]';
export const GENACCESS_CREATED = (
  slug: string,
  _code: string,
  expires: string | null
) =>
  `✅ Код доступу створено для курсу ${slug}.${
    expires ? `\nДійсний до: ${expires}` : ''
  }`;
export const GENACCESS_CODE = (code: string) => code;
export const GENACCESS_LINK = (url: string) =>
  `🔗 Посилання для старту: ${url}`;
export const GENACCESS_ERROR = '⚠️ Не вдалося створити код';

export const REDEEM_USAGE = '⚠️ Використай: /redeem <code>';
export const REDEEM_INVALID = '⚠️ Код недійсний або прострочений';
export const REDEEM_USED = '⚠️ Код вже використано';
export const REDEEM_ALREADY_ENROLLED = (courseName: string) =>
  `⚠️ Ти вже зареєстрований на курс "${courseName}". Спочатку заверши поточний курс, щоб почати новий.`;

// Course restart messages
export const COURSE_COMPLETED_RESTART = (courseName: string) =>
  `🎉 Вітаю! Ти завершив курс "${courseName}"!\n\n` +
  `Хочеш пройти курс знову? Це допоможе закріпити результати та покращити здоров'я ще більше! 💪\n\n` +
  `Натисни кнопку нижче, щоб почати курс заново:`;

export const COURSE_IN_PROGRESS_RESTART = (courseName: string, currentDay: number, totalDays: number) =>
  `📚 Ти вже проходиш курс "${courseName}" (день ${currentDay}/${totalDays})\n\n` +
  `Хочеш почати курс заново з першого дня? Поточний прогрес буде скинуто.\n\n` +
  `Натисни кнопку нижче, щоб почати курс заново:`;

export const RESTART_BUTTON_TEXT = '🔄 Почати курс заново';
export const CANCEL_BUTTON_TEXT = '❌ Скасувати';
export const START_DAY_1_BUTTON_TEXT = '🚀 Поїхали!';
export const REDEEM_OK = (slug: string) =>
  `✅ Тебе зараховано на курс: ${slug}!`;

// Remove user (from current course only)
export const REMOVEUSER_USAGE = '⚠️ Використай так: /removeuser <telegram_id>';
export const REMOVEUSER_ERROR = '⚠️ Помилка при видаленні користувача';
export const REMOVEUSER_SUCCESS = (telegramId: number, courseTitle: string) =>
  `✅ Користувач ${telegramId} видалений з курсу "${courseTitle}"`;
export const REMOVEUSER_NOT_FOUND = (telegramId: number) =>
  `⚠️ Користувач ${telegramId} не знайдений у поточному курсі`;

// Delete user (full remove: users, courses, site list — for testing from scratch)
export const DELETEUSER_USAGE = '⚠️ Використай так: /deleteuser <telegram_id>';
export const DELETEUSER_ERROR = '⚠️ Помилка при повному видаленні користувача';
export const DELETEUSER_SUCCESS = (telegramId: number) =>
  `✅ Користувач ${telegramId} повністю видалений. Він з’явиться як новий при /start.`;
export const DELETEUSER_NOT_FOUND = (telegramId: number) =>
  `⚠️ Користувач ${telegramId} не знайдений.`;

// Send day to user
export const SENDDAY_USAGE = '⚠️ Використай так: /sendday <telegram_id> <день>';
export const SENDDAY_ERROR = '⚠️ Помилка при надсиланні відео';
export const SENDDAY_SUCCESS = (telegramId: number, day: number) =>
  `✅ Відео дня ${day} надіслано користувачу ${telegramId}`;
export const SENDDAY_USER_NOT_FOUND = (telegramId: number) =>
  `⚠️ Користувач ${telegramId} не знайдений у поточному курсі`;
export const SENDDAY_INVALID_DAY = '⚠️ Некоректний номер дня';
export const SENDDAY_VIDEO_NOT_FOUND = (day: number) =>
  `⚠️ Відео для дня ${day} не знайдено в поточному курсі`;

// Start flow
export const START_ASK_CODE =
  '🔑 Надішли, будь ласка, свій код доступу командою /redeem <code> або скористайся посиланням з параметром.';

/** Platform cabinet reminders (`?start=member`). No course enroll, no access code. */
export const START_MEMBER_CONNECTED =
  '✅ Бот підключено. Нагадування з кабінету прийдуть сюди.';

// Site visitors
export const SITE_VISITOR_COURSE_NOT_FOUND = '⚠️ На жаль, курс не знайдено або наразі недоступний.';
export const PAYMENT_COMPLETION_ERROR = '⚠️ Помилка при обробці оплати. Будь ласка, зверніться до підтримки.';
export const PAYMENT_ALREADY_ENROLLED = (courseName: string) =>
  `✅ Ти вже зареєстрований на курс "${courseName}"!`;

// Courses (мультикурсова логіка)
export const COURSE_NOT_FOUND = '⚠️ Курс не знайдено';
export const COURSES_EMPTY = '📂 Наразі курсів немає';
export const listCourses = (list: string) => `🎓 Курси:\n${list}`;
export const listCourseSlugs = (list: string) => `🔖 Слаги курсів:\n${list}`;

export const CREATECOURSE_USAGE = '⚠️ Використай: /createcourse <slug> <title>';
export const CREATECOURSE_OK = (slug: string) => `✅ Курс ${slug} створено`;
export const CREATECOURSE_ERROR = '⚠️ Не вдалося створити курс';

export const SETCOURSE_USAGE = '⚠️ Використай: /setcourse <slug>';
export const SETCOURSE_OK = (slug: string) =>
  `✅ Поточний курс встановлено: ${slug}`;

// Sync courses from config
export const SYNC_COURSES_START = '🔄 Синхронізую курси з конфігурації...';
export const SYNC_COURSES_DONE = '✅ Курси синхронізовано';
export const SYNC_COURSES_ERROR = '⚠️ Не вдалося синхронізувати курси';

// Admin context
export const CONTEXT_NOT_SET =
  'ℹ️ Поточний курс не встановлено. Використай /setcourse <slug>';
export const CONTEXT_CURRENT = (slug: string, title: string) =>
  `🧭 Поточний курс: ${slug} — ${title}`;

// Admin notifications
export const NEW_USER_ENROLLMENT_NOTIFICATION = (
  userDisplayName: string,
  telegramId: number,
  courseTitle: string,
  courseSlug: string,
  startDate: string
) =>
  `🎉 Новий учасник курсу!\n\n` +
  `👤 Користувач: ${userDisplayName}\n` +
  `🆔 Telegram ID: ${telegramId}\n` +
  `📚 Курс: ${courseTitle} (${courseSlug})\n` +
  `📅 Дата початку: ${startDate}\n` +
  `⏰ Час реєстрації: ${new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' })}`;

export const NEW_INSTAGRAM_USER_NOTIFICATION = (
  userDisplayName: string,
  telegramId: number,
  funnelName: string,
  courseTitle: string
) =>
  `📱 Новий користувач з Instagram!\n\n` +
  `👤 Користувач: ${userDisplayName}\n` +
  `🆔 Telegram ID: ${telegramId}\n` +
  `📚 Фаннел: ${funnelName} — ${courseTitle}\n` +
  `⏰ Час: ${new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' })}`;

// Lesson completion
export const LESSON_COMPLETED = (day: number) =>
  `✅ День ${day} завершено! Відмінна робота! 🎉`;
export const COMPLETION_ERROR = '⚠️ Помилка при відмітці завершення уроку.';
export const COMPLETION_BUTTON_TEXT = '💪 Виконано!';
export const COMPLETION_BUTTON_DISABLED_TEXT = '💚 Здоров\'я покращено!';

// Review form after the last course day (sent by the evening slot)
export const REVIEW_REQUEST_MESSAGE = `🎉 Вітаю з завершенням курсу!\n\nБуду дуже вдячна, якщо ти залишиш відгук про курс. Це допоможе мені покращити програму та допомогти іншим людям.\n\nПісля відгуку ти отримаєш бонусне відео! 🎁`;
export const REVIEW_LEAVE_BUTTON_TEXT = '📝 Залишити відгук';
export const REVIEW_DONE_BUTTON_TEXT = '✅ Я залишив(ла) відгук';
export const BONUS_VIDEO_CAPTION = '🎁 Бонусне відео для тебе! Дякую за відгук! 💙';
export const SEND_DAILY_SUMMARY = (sent: number, failed: number, blocked: number) =>
  `✅ Готово. Надіслано: ${sent}, помилок: ${failed}, заблокували бота: ${blocked}. Ті, кому сьогодні вже надіслано, пропущені.`;
export const SENDDAY_NOT_DELIVERED = (telegramId: number, reason: 'blocked' | 'failed') =>
  reason === 'blocked'
    ? `⚠️ Не доставлено ${telegramId}: людина заблокувала бота або не натискала Start. Позначено неактивною.`
    : `⚠️ Не вдалося надіслати ${telegramId}. Деталі в логах.`;

/** Prefix for a lesson missed after 22:00 and sent the next morning. */
export const LATE_LESSON_LABEL = '⏪ Вчорашній урок';
export const withLateLabel = (text: string) => `${LATE_LESSON_LABEL}\n\n${text}`;

// Platform intensives
export const INTENSIVE_QUEUED = (title: string) => `📌 Інтенсив «${title}» стартує після завершення поточного. Я напишу тобі в день старту.`;
export const PLATFORM_MANAGED = '🛠 Курси й відео тепер редагуються в адмінці платформи («Інтенсиви»).';
export const MEDIA_SAVED = '✅ Відео збережено в медіабібліотеку платформи. Його можна вибрати в редакторі уроків.';
export const MEDIA_SAVE_FAILED = '⚠️ Не вдалося зберегти відео на платформі. Спробуй ще раз пізніше.';
export const ENROLL_NOT_APPLIED = (enrollmentId: string, reason: 'unknown_intensive' | 'already_active') =>
  `⚠️ Зарахування ${enrollmentId} не застосовано: ${reason === 'already_active' ? 'цей інтенсив у людини вже йде — прогрес не чіпали' : 'бот не знає цього інтенсиву'}. Перевір в адмінці платформи («Учасниці»).`;

// Scheduler health (bot admin)
export const ADMIN_DELIVERY_FAILING = (error: string) =>
  `⚠️ Розсилка уроків з помилкою — уроки й мотивація можуть не надсилатися.\n\n${error}\n\nДеталі — у логах Railway. Наступне нагадування не раніше ніж за годину.`;
export const ADMIN_DELIVERY_RECOVERED = '✅ Розсилка уроків знову працює.';

// Delivery problems (bot admin), each told once
export const ADMIN_DELIVERY_PROBLEMS = (problems: string[]) => `⚠️ Доставка: потрібна увага.\n\n${problems.map((p) => `• ${p}`).join('\n')}`;
export const PROBLEM_REFUSED_PART = (slug: string, day: number, part: string, answer: string) =>
  `${slug}, день ${day}, частина ${part}: Telegram її не прийняв (${answer}). Решта уроку йде без неї. Виправ урок в адмінці платформи.`;
export const PROBLEM_UNKNOWN_BLOCK = (slug: string, day: number, part: string) =>
  `${slug}, день ${day}, частина ${part}: бот не знає такого типу блоку й пропустив його. Потрібне оновлення бота.`;
export const PROBLEM_EVENT_PARKED = (type: string, reason: string, attempts: number) =>
  `Подію «${type}» сайт не прийняв ${attempts} разів (${reason}). Її відкладено, інші події йдуть далі.`;

// Old WayForPay return link /start paid-<slug> (closed)
export const PAID_LINK_CLOSED = 'Оплата курсу тепер на сайті. Увійди через Telegram і оплати там — після оплати курс сам з’явиться тут.';
export const PAID_LINK_CLOSED_NO_URL = 'Оплата курсу тепер на сайті Марго. Якщо ти вже оплатила — напиши @fitness_coach93.';
export const PAID_LINK_BUTTON = 'Перейти до оплати';
export const PAID_LINK_ALREADY = '✅ Ти вже на курсі — уроки приходять сюди. Нічого оплачувати не треба.';
export const ADMIN_PAID_LINK_NOTICE = (slug: string, telegramId: number, alreadyOnCourse: boolean) =>
  `ℹ️ Хтось прийшов зі старим посиланням paid-${slug} (id ${telegramId}). ${alreadyOnCourse ? 'Вже на курсі — нічого не змінено.' : 'Не зараховано, надіслано посилання на оплату на сайті.'}`;
