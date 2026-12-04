# Ulkoiset tehtävät: tuloksen lähetys OSSIin

Ulkoinen tehtävä on projekti, jonka tarkistaa toinen järjestelmä. Esimerkkejä ovat GitHub
Classroomin automaattitarkistus ja oma testiskripti. Järjestelmä lähettää opiskelijan tuloksen
OSSIin, ja hyväksytty tulos merkitsee projektin hyväksytyksi ja kuittaa sen osaamiset.

## Avain

Pääkäyttäjä luo avaimen ulkoisen tehtävän projektin sivulla. Avain näytetään vain kerran,
joten tallenna se heti, esimerkiksi GitHubin salaisuudeksi `OSSI_KEY`. Uusi avain korvaa
vanhan, ja vanha lakkaa toimimasta.

## Lähetys

    POST https://ossi2.esedu.fi/api/external/results
    Authorization: Bearer <avain>
    Content-Type: application/json

    {
      "studentEmail": "etunimi.sukunimi@esedulainen.fi",
      "passed": true,
      "score": 100,
      "details": "5/5 testiä läpi",
      "url": "https://github.com/…/actions/runs/123"
    }

| Kenttä | Pakollinen | Merkitys |
|---|---|---|
| `studentEmail` | kyllä | Opiskelijan OSSI-sähköposti (isot ja pienet kirjaimet ovat samat) |
| `passed` | kyllä | `true` hyväksyy projektin, `false` jättää sen työn alle |
| `score` | ei | Pisteet tai prosentit tiedoksi |
| `details` | ei | Lyhyt kuvaus, enintään 2000 merkkiä |
| `url` | ei | Linkki tarkistukseen, esimerkiksi GitHub Actionsin ajoon |

Projekti tunnistetaan avaimesta. Jos opiskelija ei ole vielä aloittanut projektia, se
lisätään hänelle. Hyväksytty projekti pysyy hyväksyttynä, vaikka myöhemmin tulisi
hylätty tulos.

### Vastaukset

| HTTP | Merkitys |
|---|---|
| 200 | Tallennettu. `accepted` kertoo, onko projekti hyväksytty, ja `acknowledged` kuitattujen osaamisten määrän. |
| 400 | `studentEmail` tai `passed` puuttuu |
| 401 | Tuntematon avain |
| 404 | Opiskelijaa ei löytynyt sähköpostilla |

Jokainen lähetys tallentuu tulos­lokiin, myös hylätyt. Opettajat näkevät lokin projektin
sivulla.

## Esimerkki: GitHub Actions

Lisää repositorioon salaisuus `OSSI_KEY`. Tässä esimerkissä opiskelijan sähköposti on
repositorion muuttujassa `STUDENT_EMAIL` (Settings → Variables).

```yaml
name: Tarkistus
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - id: tests
        run: npm test
        continue-on-error: true
      - name: Lähetä tulos OSSIin
        if: always()
        env:
          OSSI_KEY: ${{ secrets.OSSI_KEY }}
          PASSED: ${{ steps.tests.outcome == 'success' }}
        run: |
          curl -sS -X POST https://ossi2.esedu.fi/api/external/results \
            -H "Authorization: Bearer $OSSI_KEY" \
            -H "Content-Type: application/json" \
            -d "{\"studentEmail\": \"${{ vars.STUDENT_EMAIL }}\", \"passed\": $PASSED, \"url\": \"$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID\"}"
```
