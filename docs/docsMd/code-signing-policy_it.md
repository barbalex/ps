# Politica di firma del codice

_Ultimo aggiornamento: 15 dicembre 2026_

---

Questa pagina descrive la firma del **PS GIS companion**. Le note sulla [pagina delle release](https://github.com/barbalex/ps/releases) indicano se ogni versione è firmata.

## Chi firma cosa

- **Windows:** il programma di installazione non è attualmente firmato.
- **macOS:** quando le credenziali sono configurate, il workflow firma l'app con il certificato Developer ID di Alexander Gabriel e la sottopone ad Apple per la notarizzazione. Altrimenti non è firmata.
- **Linux:** i pacchetti non sono firmati.

## Come nasce una firma

1. Una versione è un tag nel [repository](https://github.com/barbalex/ps). GitHub Actions ne costruisce i programmi di installazione, sui computer di GitHub e da nessun'altra parte.
2. Il workflow indica lo stato della firma nelle note della release.

## Privacy

Il compagno sincronizza i tuoi dati con promote-species.app dopo che hai effettuato l'accesso. Ciò che memorizza e ciò che invia è scritto nell'[informativa sulla privacy](/docs/privacy-policy).

## Cosa significa la firma per te

- **Windows:** SmartScreen può avvisare che il programma di installazione non è firmato. Sotto **Ulteriori informazioni** puoi scegliere **Esegui comunque**.
- **macOS:** Gatekeeper può bloccare un'app non firmata; vedi le [istruzioni di installazione](/docs/desktop-gis).
