import nodemailer from "nodemailer";

// A login only when SMTP_USER is set: Esedu's mail connector (Office 365, port 25) needs none.
const port = Number(process.env.SMTP_PORT || 25);
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } } : {}),
});

const from = () => process.env.SMTP_FROM || "Esedu <no-reply@esedu.fi>";

/** The link a teacher sends to a job supervisor. */
export async function sendMagicLink(email: string, url: string) {
    await transporter.sendMail({
        from: from(),
        to: email,
        subject: "OSSI: kirjautumislinkki harjoittelujaksolle",
        html: `
      <p>Hei,</p>
      <p>pääset seuraamaan ohjaamasi opiskelijan harjoittelujaksoa OSSIssa alla olevasta linkistä.</p>
      <p><a href="${url}" style="padding:10px 16px;background:#007bff;color:white;border-radius:5px;text-decoration:none;">Avaa OSSI</a></p>
      <p>Linkin voi käyttää kerran, ja se on voimassa 7 päivää. Kirjautuminen on voimassa viikon.
      Sen jälkeen voit pyytää OSSIn kirjautumissivulla sähköpostiisi uuden koodin.</p>
      <p>Jos et odottanut tätä viestiä, voit jättää sen huomiotta.</p>
    `,
    });
}

/** The code a job supervisor asks for when the session has ended. */
export async function sendLoginCode(email: string, code: string) {
    await transporter.sendMail({
        from: from(),
        to: email,
        subject: `OSSI: kirjautumiskoodi ${code}`,
        html: `
      <p>Kirjautumiskoodisi OSSIin on:</p>
      <p style="font-size:24px;font-weight:bold;letter-spacing:4px;">${code}</p>
      <p>Koodi on voimassa 15 minuuttia, ja sen voi käyttää kerran.</p>
      <p>Jos et pyytänyt koodia, voit jättää tämän viestin huomiotta.</p>
    `,
    });
}
