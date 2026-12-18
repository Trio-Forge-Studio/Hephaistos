// The account emails. Clients ignore most CSS, so the layout is nested tables with inline styles.
// The images live on the site, under public/email.

export interface Message {
  subject: string;
  text: string;
  html: string;
}

interface Content {
  subject: string;
  preheader: string;
  title: string;
  accent: string;
  body: string;
  action: string;
  url: string;
  note: string;
  prompt?: { text: string; image: string; alt: string };
}

const sans = "Inter,'Segoe UI',Helvetica,Arial,sans-serif";
const display = "'Bricolage Grotesque',Inter,'Segoe UI',Arial,sans-serif";
const mono = "Consolas,'Courier New',monospace";
const spark = "#ff8a4c";

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const responsive = `
body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table,td{mso-table-lspace:0pt;mso-table-rspace:0pt}
img{-ms-interpolation-mode:bicubic;border:0;display:block}
.cta:hover{background:#ff9e67!important}
@media screen and (max-width:560px){
  .outer{padding:16px 10px!important}
  .brand{padding-top:32px!important;padding-bottom:26px!important}
  .brand img{width:140px!important}
  .title{padding:0 12px!important}
  .title h1{font-size:28px!important;line-height:34px!important;letter-spacing:-1.1px!important}
  .bodycopy{padding:14px 22px 23px!important;font-size:15px!important;line-height:23px!important}
  .prompt{padding:32px 26px 0!important;font-size:13px!important;line-height:20px!important}
  .note{padding:20px 21px!important;font-size:13px!important}
  .foot{font-size:12px!important;padding:20px 4px!important}
}`;

const table = (style: string, rows: string, width = "100%") =>
  `<table role="presentation" width="${width}" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-spacing:0;${style}">${rows}</table>`;

function render(site: string, content: Content): Message {
  const home = new URL("/", site).href;
  const asset = (path: string) => escape(new URL(path, site).href);
  const url = escape(content.url);
  const prompt = content.prompt
    ? `<tr><td align="center" class="prompt" style="padding:42px 16px 0;color:#eadbd1;font-family:${mono};font-size:14px;line-height:22px;letter-spacing:-.25px;"><span style="color:${spark};font-weight:700;">&gt;</span>&nbsp; ${escape(content.prompt.text)}</td></tr>
<tr><td align="center" style="font-size:0;line-height:0;padding-top:18px;"><img width="598" src="${asset(content.prompt.image)}" alt="${escape(content.prompt.alt)}" style="display:block;width:100%;max-width:598px;height:auto;font:14px/21px Arial;color:#d9ccc5;"></td></tr>`
    : `<tr><td style="font-size:0;line-height:0;height:20px;">&nbsp;</td></tr>`;

  const card = table(
    `table-layout:fixed;width:100%;max-width:600px;background:#141211;border:1px solid #332d29;border-radius:14px;overflow:hidden;font-family:${sans};`,
    `<tr><td align="center" class="brand" style="padding:43px 18px 34px;"><a href="${escape(home)}" style="text-decoration:none;color:#ffffff;"><img src="${asset("/email/logo.png")}" width="158" alt="Rofoundry" style="width:158px;height:auto;display:block;font:bold 22px Arial;color:#ffffff;"></a></td></tr>
<tr><td align="center" class="title" style="padding:0 18px;"><h1 style="font-family:${display};font-size:40px;line-height:46px;color:#fffaf6;margin:0;font-weight:700;letter-spacing:-1.95px;">${escape(content.title)} <span style="color:${spark};">${escape(content.accent)}</span></h1></td></tr>
<tr><td align="center" class="bodycopy" style="font-family:${sans};font-size:16px;color:#cec8c4;line-height:25px;padding:14px 38px 26px;"><p style="max-width:374px;margin:0 auto;">${escape(content.body)}</p></td></tr>
<tr><td align="center">${table(
      "width:auto;margin:0 auto;",
      `<tr><td bgcolor="${spark}" style="border-radius:5px;mso-padding-alt:15px 26px;"><a class="cta" href="${url}" style="display:inline-block;background:${spark};color:#1a110c;font-family:${sans};font-size:16px;line-height:21px;font-weight:700;letter-spacing:-.3px;border-radius:5px;padding:15px 26px;text-decoration:none;mso-padding-alt:0;">${escape(content.action)} &nbsp;<span aria-hidden="true" style="font:bold 19px/18px Arial;">&#8594;</span></a></td></tr>`,
      "auto",
    )}</td></tr>
${prompt}
<tr><td align="center" class="note" style="font-family:${sans};color:#b4aca6;padding:22px;font-size:13px;line-height:20px;">${escape(content.note)}</td></tr>`,
  );

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><meta name="x-apple-disable-message-reformatting"><title>${escape(content.subject)}</title><style>${responsive}</style></head>
<body bgcolor="#0b0b0b" style="margin:0;padding:0;background:#0b0b0b;color:#ffffff;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escape(content.preheader)}${"&zwnj;&nbsp;".repeat(60)}</div>
${table(
  "width:100%;background:#0b0b0b;",
  `<tr><td align="center" class="outer" style="padding:40px 18px 24px;"><!--[if mso]><table role="presentation" width="600" border="0" cellspacing="0" cellpadding="0"><tr><td><![endif]-->${table(
    "table-layout:fixed;width:100%;max-width:600px;margin:0 auto;",
    `<tr><td align="center">${card}</td></tr>
<tr><td align="center" class="foot" style="padding:23px 10px 10px;color:#938d88;font-size:13px;line-height:20px;font-family:${sans};"><a href="${escape(home)}" style="color:#b1aba6;font-weight:600;text-decoration:none;">Rofoundry</a> by Trio Forge Studio</td></tr>`,
  )}<!--[if mso]></td></tr></table><![endif]--></td></tr>`,
)}
</body></html>`;

  const text = [
    `${content.title} ${content.accent}`,
    `${content.body}\n${content.url}`,
    ...(content.prompt ? [`> ${content.prompt.text}`] : []),
    content.note,
    `Rofoundry by Trio Forge Studio\n${home}`,
  ].join("\n\n");

  return { subject: content.subject, text, html };
}

export const verifyEmail = (site: string, url: string) =>
  render(site, {
    subject: "Verify your Rofoundry email",
    preheader: "Confirm your email, then try a first idea for your Roblox game.",
    title: "Welcome to",
    accent: "Rofoundry.",
    body: "Confirm your email to finish setting up your account, then try a prompt like this in your first Roblox project.",
    action: "Verify my email",
    url,
    note: "This link expires in 1 hour. If you didn’t create this account, you can ignore this email.",
    prompt: {
      text: "Make the bridge crumble behind me as I run.",
      image: "/email/bridge.jpg",
      alt: "A runner crosses a crumbling bridge above a river of molten metal.",
    },
  });

export const resetPassword = (site: string, url: string) =>
  render(site, {
    subject: "Reset your Rofoundry password",
    preheader: "Choose a new password for your Rofoundry account.",
    title: "Reset your",
    accent: "password.",
    body: "Choose a new password to sign back in and pick up where you left off.",
    action: "Choose a new password",
    url,
    note: "This link expires in 1 hour. If you didn’t ask for this, you can ignore this email and your password won’t change.",
  });
