# Vanhan OSSI:n teemojen ja projektien tuonti

Paikallinen työkalu, jolla valitaan vanhan OSSI:n teemoja ja projekteja ja tuodaan ne OSSI 2:een.
Vanhan OSSI:n sisältö haetaan sen sisältörajapinnasta tai luetaan SQL-vedoksesta.

## Käyttö

Vanhan OSSI:n sisältörajapinnasta (siirtymäkauden aikana):

```bash
cd ossi-api
export OSSI2_API_TOKEN=...   # sama avain kuin vanhan OSSI:n palvelimen .env-tiedostossa
npm run legacy-import -- --url https://ossi.esedu.fi/api/sisalto
```

Rajapinta on vanhan OSSI:n repossa (`app/controllers/api/Sisalto.php`, käyttöönotto `docs/yllapito.md`).
Se palauttaa vain alla luetellut sisältötaulut. Kun vanhaan OSSI:in on lisätty teemoja tai projekteja,
paina sivun yläreunan **Hae uudelleen**; työkalua ei tarvitse käynnistää uudelleen.

SQL-vedoksesta (MySQL-palvelinta ei tarvita):

```bash
npm run legacy-import -- --dump ~/Downloads/ossi_db.sql
```

Avaa http://localhost:5180. Sivun yläreunassa näkyy lähde ja kohdetietokanta. Muu kuin paikallinen
kehityskanta (`localhost:5432`) näkyy punaisena.

Tuonti tehdään kolmessa vaiheessa omilla välilehdillään:

Käsitteet: vanhan OSSI:n **teemapäivä** (esim. "TVP1 - Tietoteknisen ympäristön käyttö") on OSSI 2:n **teema**,
eli tutkinnon osan alla oleva kokonaisuus. Vanhan OSSI:n "teema" taas on ammattitaitovaatimuksen alaotsikko
(esim. "Opiskelija ohjelmoi"); ne ja niiden osaamiset tulevat OSSI 2:een ePerusteista, joten niitä ei tuoda.

**1. Teemat** (vanhat teemapäivät)
1. Valitse vanha peruste (esim. Tieto- ja viestintätekniikka TiVi). Tutkinnon osaan liittymättömät
   teemapäivät löytyvät valinnasta "Ilman tutkinnon osaa".
2. Tarkista jokaisen vanhan tutkinnon osan kohde OSSI 2:ssa. Työkalu ehdottaa saman nimistä ePerusteiden
   tutkinnon osaa uusimmasta perusteesta; valitse "Ei tuoda", jos osaa ei haluta.
3. Valitse tuotavat teemat, esikatsele ja tuo. Kuvaus ja materiaalit tulevat mukana; järjestys tutkinnon
   osan sisällä tulee tunnuksen numerosta (TVP0, TVP1 …).

**2. Projektit**
1. Välilehdellä näkyvät vain teemat, jotka on jo tuotu OSSI 2:een.
2. Valitse teeman alle liitettävät projektit. Ehdolla ovat saman vanhan tutkinnon osan projektit
   ryhmiteltynä vanhojen ammattitaitovaatimusotsikoiden mukaan (vanhassa OSSI:ssa projekteja ei ollut
   liitetty teemapäiviin). "Näytä kaikki projektit" näyttää myös muiden tutkinnon osien projektit.
3. Esikatsele ja tuo. Projektit luodaan ja liitetään teemoihin; teemoja ei tässä vaiheessa luoda.

**3. Osaamiset**
1. Tuotujen projektien vanhat osaamiset (`osaaminen`) liitetään ePerusteiden osaamisiin (ammattitaitovaatimuksiin),
   kun teksti on sama tai lähes sama (esim. "ratkoa" / "ratkoo"). Liitos tehdään kaikkiin tuotuihin projekteihin,
   joissa vanha osaaminen on. Ehdolla ovat vanhan osaamisen tutkinnon osan (nimen perusteella) ja projektin
   teemojen tutkinnon osien osaamiset.
2. Vanhat osaamiset, joita ei löydy nykyisistä ePerusteista, ohitetaan: ne ovat poistuneista perusteista tai itse
   keksittyjä.
3. Valintaa voi muuttaa ("Muuta valintaa"). Esikatsele ja tallenna. Liitokset lisätään projekteihin; olemassa
   olevia liitoksia ei poisteta. Projektin kuvauksen loppuun tuotu vanha osaamislista ("Osaamiset (vanha OSSI)")
   jää ennalleen.

Muutetut valinnat muistetaan selaimessa. Kun projekteja tuodaan lisää, tallenna osaamiset uudelleen.

Kaikki tuonnit tallentuvat yhdessä transaktiossa: joko kaikki tai ei mitään. Jo tuodut teemat ja projektit
näkyvät merkittyinä, eikä niitä voi valita uudelleen. Valinnat muistetaan selaimessa, joten tuonnin voi tehdä
osissa. Jo olemassa olevaa teemaa (sama nimi samassa tutkinnon osassa) tai projektia (sama nimi) ei luoda
toiseen kertaan; projekti vain liitetään uuteen teemaan.

## Kohdetietokanta

Oletuksena paikallinen kehityskanta (`postgresql://postgres:postgres@localhost:5432/postgres`, `npm run dev`).
Muuhun kantaan tuodaan antamalla `DATABASE_URL`:

```bash
DATABASE_URL='postgresql://...' npm run legacy-import -- --url https://ossi.esedu.fi/api/sisalto
```

OSSI 2:n palvelimen kanta ei näy kontin ulkopuolelle, joten sinne tuodaan SSH-tunnelin kautta:

```bash
# palvelimella: kantakontin osoite
sudo docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' ossi-api-prod-db-1
# omalla koneella, omaan terminaaliin
ssh -N -L 15432:<kontin osoite>:5432 it-admin@ossi2.esedu.fi
# salasana: POSTGRES_PASSWORD palvelimen /srv/ossi2/ossi-api/.env-tiedostosta (oletus postgres)
DATABASE_URL='postgresql://postgres:<salasana>@localhost:15432/postgres' npm run legacy-import -- --url https://ossi.esedu.fi/api/sisalto
```

Ota palvelimen kannasta varmuuskopio ennen tuontia (ks. `ossi2.0-front/docs/deploy.md`).

Tuo ensin paikalliseen kantaan ja tarkista tulos OSSI 2:ssa ennen tuotantoa. Kohdekannassa pitää olla
tutkinnot ePerusteista (student-management-api tuo ne käynnistyessään).

## Mitä tuodaan

| Vanha OSSI | OSSI 2 |
|---|---|
| `teemapaivat` | teema (`qualification_unit_parts`) valittuun tutkinnon osaan: aihe, kuvaus (HTML), materiaali, järjestys |
| `projektit` | projekti (`qualification_projects`): nimi, kuvaus (HTML) ja sen perään vanhat osaamiset, materiaalit, aktiivisuus, kesto (`prj_max_aika`, päiviä) |
| valinta työkalussa | projektin liitos teemaan |
| `osaaminen` (kohdistus työkalussa) | projektin osaamisliitos ePerusteiden osaamiseen (`competence_requirements_in_projects`) |

Ei tuoda: vanhat ammattitaitovaatimusotsikot ja osaamiset sellaisinaan (`teema`, `osaaminen`; tulevat ePerusteista, vaiheessa 3 vain kohdistetaan),
teemapäivien toteutuskerrat ja ilmoittautumiset (`teemapaiva_ilmotus`), liitetiedostot (esikatselu listaa ne),
projektin taso ja tekijä sekä mitään käyttäjä-, opiskelija- tai suoritustietoja. Vedoksesta ja rajapinnasta luetaan vain
sisältötaulut (`ops_perusteet`, `tutkinnonosa`, `teemapaivat`, `teemapaiva_liitteet`, `teema`, `teos`,
`osaaminen`, `prjos`, `projektit`, `projekti_liitteet`).
