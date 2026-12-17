# Toimintaloki

OSSI tallentaa toimintalokiin, kuka teki mitä ja milloin (#93). Lokin avulla nähdään esimerkiksi, onko opiskelija aktiivinen, ja selvitetään, mitä projektille on tapahtunut.

## Mitä kirjataan

| Toiminto | Kirjaaja | Lisätiedot |
| --- | --- | --- |
| `LOGIN`, `FIRST_LOGIN` | auth-api | kirjautumistapa (`microsoft`, `dev`, `magic-link`, `code`) |
| `LOGIN_FAILED` | auth-api | syy; tuntemattoman tunnuksen sähköpostiosoite |
| `JOB_SUPERVISOR_LINK_SENT` | auth-api | ei lisätietoja; tekijä on opettaja, kohde työpaikkaohjaaja |
| `JOB_SUPERVISOR_ACCESS_REVOKE` | auth-api | katkaistujen istuntojen määrä |
| `PROJECT_START`, `PROJECT_CANCEL` | SMA | `automatic` (ulkoinen tehtävä), `teamId`, `leftTeam` |
| `PROJECT_RETURN`, `PROJECT_RETURN_CANCEL` | SMA | `team`, `automatic` (testi, jossa on avoimia kysymyksiä) |
| `PROJECT_ACCEPT`, `PROJECT_REJECT` | SMA | kuitattujen osaamisten määrä, `automatic` (testi tai ulkoinen tehtävä) |
| `QUIZ_ATTEMPT` | SMA | pistemäärä ja läpäisy |
| `TEAM_JOIN`, `TEAM_LEAVE` | SMA | `teamId`, `created`, `movedFrom` |
| `EXTERNAL_RESULT` | SMA | läpäisy ja pistemäärä |
| `COMPETENCE_ACKNOWLEDGE`, `COMPETENCE_ACKNOWLEDGE_CANCEL` | SMA | osaamisten tunnisteet tai tutkinnon osa sekä tapa |
| `HOKS_UNIT_ADD`, `HOKS_UNIT_REMOVE` | SMA | tutkinnon osa |
| `HOKS_COMPLETION_CHANGE` | SMA | suoritustapa (koko tutkinto ↔ tutkinnon osia): `from`, `to` |
| `EXTERNAL_SERVICE_ADD`, `EXTERNAL_SERVICE_UPDATE`, `EXTERNAL_SERVICE_REMOVE` | SMA | palvelun tunniste ja nimi |
| `SAMPLE_STUDENT_OPEN`, `SAMPLE_STUDENT_RESET` | SMA | – (kohde = mallioppilas, tekijä = henkilökunnan jäsen) |
| `FEEDBACK_ISSUE`, `FEEDBACK_CLOSE` | SMA | `feedbackId`, `issueUrl`; pääkäyttäjä teki palautteesta GitHub-issuen tai merkitsi sen käsitellyksi |
| `STAFF_APPROVE`, `STAFF_ROLE_CHANGE`, `STAFF_ARCHIVE`, `STAFF_RESTORE` | SMA | vanha ja uusi rooli |
| `PROJECT_VIEW`, `THEME_VIEW` | front (`logView`) | ei lisätietoja; sama näkymä kirjataan enintään kerran minuutissa |
| `INTERNSHIP_VIEW` | SMA | `internshipId`; työpaikkaohjaaja avasi opiskelijan harjoittelujakson, enintään kerran minuutissa |
| `INTERNSHIP_WORKDAY_REVIEW` | SMA | `internshipId`, `entryIds`, `status` (`APPROVED`, `REJECTED` tai `null` = päätös peruttu) ja kaikkien hyväksynnässä `approved`; työpaikkaohjaaja hyväksyi tai hylkäsi työpäiviä |
| `INTERNSHIP_COMPETENCE_OBSERVATION` | SMA | `internshipId`, `competenceRequirementId`, `demonstrated` ja `commented` (ei kommenttia itseään); työpaikkaohjaaja merkitsi tai kommentoi osaamista |

Merkinnässä on aina toiminto ja aika. Lisäksi siinä voi olla:

- **käyttäjä** eli tekijä (tyhjä, kun toiminnon teki järjestelmä)
- **kohdehenkilö**, esimerkiksi projektin opiskelija tai henkilökunnan jäsen, jonka roolia muutettiin
- **projekti tai teema**

Lokiin ei tallenneta sisältöä: ei suunnitelmia, raportteja, vastauksia, palautetta eikä kuittausten kuvauksia. Uuden toiminnon lisätiedoiksi saa laittaa vain tiedon siitä, mitä tapahtui.

Kirjaus tehdään vasta, kun varsinainen toiminto on onnistunut. Jos kirjaus epäonnistuu, virhe kirjoitetaan vain palvelun lokiin, eikä toiminto esty.

## Kuka näkee lokin

- **Pääkäyttäjä** näkee koko lokin.
- **Opettaja ja opo** näkevät opiskelijan lokin, eli merkinnät, joiden kohdehenkilö on opiskelija.
- **Opiskelija** näkee oman lokinsa.

## Rajapinta

- GraphQL:
  - `activityLog(studentId, action, projectId, partId, from, to, page, pageSize)`. Uusimmat merkinnät tulevat ensin, ja sivun koko on enintään 100. `action` voi sisältää useita toimintoja pilkulla erotettuina.
  - `logView(action, projectId, partId, studentId)`. Opettaja voi kertoa `studentId`:llä, kenen projektin hän avasi.
- SMA: `GET /activity` ja `POST /activity/views`

## Säilytysaika

Merkinnät poistetaan automaattisesti, kun ne ovat vanhempia kuin `ACTIVITY_LOG_RETENTION_DAYS` päivää. Oletus on 365 päivää. Student-management-api siivoaa lokin käynnistyessään ja sen jälkeen kuuden tunnin välein.

Projektin tai teeman poistaminen ei poista lokimerkintöjä. Käyttäjän poistaminen poistaa ne merkinnät, joissa hän on kohdehenkilönä.

## Tietosuoja

Loki sisältää opiskelijoiden henkilötietoja, joten tietosuojaselosteessa pitää mainita:

- säilytysaika (`ACTIVITY_LOG_RETENTION_DAYS`, oletus 12 kuukautta)
- kuka saa lokia nähdä (yllä)
- mitä lokiin tallennetaan (taulukko yllä) ja ettei sisältöä tallenneta
