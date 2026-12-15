# Politica di firma del codice

_Ultimo aggiornamento: 15 dicembre 2026_

---

I programmi di installazione del **PS GIS companion** per macOS e Windows vengono firmati prima che una versione sia pubblicata. Questa pagina dice da chi e come. Se una versione è firmata, lo dicono le sue note sulla [pagina delle release](https://github.com/barbalex/ps/releases).

Firma gratuita fornita da [SignPath.io](https://signpath.io), certificato della [SignPath Foundation](https://signpath.org) («Free code signing provided by SignPath.io, certificate by SignPath Foundation»).

## Chi firma cosa

- **Windows:** il programma di installazione è firmato dalla [SignPath Foundation](https://signpath.org). La Foundation firma gratuitamente progetti open source, a proprio nome e non a nome del progetto. Firma il programma di installazione stesso; i file che installa restano come li ha costruiti il workflow.
- **macOS:** l'app è firmata con il certificato Developer ID di Alexander Gabriel e notarizzata da Apple.
- **Linux:** i pacchetti non sono firmati.

## Come nasce una firma

1. Una versione è un tag nel [repository](https://github.com/barbalex/ps). GitHub Actions ne costruisce i programmi di installazione, sui computer di GitHub e da nessun'altra parte.
2. Il workflow consegna alla Foundation il programma di installazione per Windows così com'è stato costruito. La Foundation verifica che il file venga da questo workflow.
3. Alexander Gabriel approva la richiesta di firma su signpath.io. Senza questa approvazione non viene firmato nulla e non viene pubblicata nessuna versione.

## Ruoli

- **Autori**, che possono modificare il codice: Alexander Gabriel
- **Approvatori**, che approvano ogni richiesta di firma: Alexander Gabriel

Chiunque abbia accesso al repository e al progetto di firma usa l'autenticazione a due fattori.

## Privacy

Il compagno sincronizza i tuoi dati con promote-species.app dopo che hai effettuato l'accesso. Ciò che memorizza e ciò che invia è scritto nell'[informativa sulla privacy](/docs/privacy-policy).

## Cosa significa la firma per te

- **Windows:** per alcuni giorni dopo una versione, Windows può ancora mostrare l'avviso di SmartScreen. Sotto **Altre informazioni** il programma di installazione si esegue comunque.
- **macOS:** al primo avvio, macOS chiede se vuoi aprire il compagno. Scegli **Apri**.
