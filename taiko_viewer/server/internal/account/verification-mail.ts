export type MailPurpose = 'register' | 'reset' | 'qq_bind';

const copy = {
  zh: {
    subjects: { register: '注册验证码', reset: '重置密码验证码', qq_bind: 'QQ 绑定验证码' },
    note: '验证码 10 分钟内有效。请勿将验证码提供给他人。如非本人操作，请忽略此邮件。'
  },
  ja: {
    subjects: { register: '新規登録の認証コード', reset: 'パスワード再設定の認証コード', qq_bind: 'QQ 連携の認証コード' },
    note: '認証コードは 10 分間有効です。他の人には教えないでください。心当たりがない場合、このメールは破棄してください。'
  }
};

export function verificationMail(code: string, purpose: MailPurpose, language: string) {
  if (!/^\d{6}$/.test(code)) throw new TypeError('Invalid verification code');
  const locale = language === 'ja' ? 'ja' : 'zh';
  const { subjects, note } = copy[locale];
  const subject = 'Sakura Taiko Viewer ' + subjects[purpose];
  return {
    subject,
    text: [subject, code, note].join('\n\n'),
    html: `<div lang="${locale}" style="font-family:sans-serif;line-height:1.6"><p>${subject}</p><p style="font-size:24px;font-weight:700;letter-spacing:0.2em">${code}</p><p>${note}</p></div>`
  };
}
