// Налаштування сторінки. Цей файл можна викладати на GitHub: тут немає секретів.
// Client ID від Google не є паролем: він публічний і працює лише з адрес, дозволених у Google Cloud.
// Поки GDRIVE_CLIENT_ID порожній, кнопка Google Drive прихована і сторінка нікуди не звертається.
window.APP_CONFIG = {
  GDRIVE_CLIENT_ID: '892864407687-m4tc2pbae9rbcf0rr2tv1p14n1eqi5d8.apps.googleusercontent.com',              // напр. '1234567890-abc.apps.googleusercontent.com'
  GDRIVE_FILE_NAME: 'money_data.json',
  TELEGRAM_BOT: 'gonkolka_money_bot'   // куди повертатися після входу, який почали в Telegram
};
