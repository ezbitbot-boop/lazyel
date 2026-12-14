// SMTP options for outgoing order mails.
export function smtpOptions(config) {
  return {
    host: 'smtp.example.invalid',
    port: 587,
    secure: false,
    auth: { user: 'orders-mailer', pass: config.smtpPassword },
  };
}
