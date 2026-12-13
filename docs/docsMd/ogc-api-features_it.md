# Pubblicare livelli per un GIS

_Ultimo aggiornamento: 13 dicembre 2026_

---

In qualità di designer o proprietario di un progetto puoi rendere disponibile un livello della mappa per un SIG come QGIS o ArcGIS Pro. Il SIG legge il livello tramite internet come servizio **OGC API – Features**.

Puoi pubblicare i tuoi livelli di luoghi, azioni, controlli e dell'area del progetto, come pure i livelli caricati. Le osservazioni non possono essere pubblicate: i loro dati sono importati.

## Pubblicare un livello

1. Apri il modulo del livello. Sotto le visualizzazioni trovi **Pubblicazioni**.
2. Fai clic su **+**. La nuova pubblicazione si apre.
3. Dalle un nome. Il nome è precompilato con il progetto e il livello, così le tue raccolte sono riconoscibili nel SIG.
4. Sotto **Accesso**, crea una credenziale. Ricevi un nome utente e una password. **La password viene mostrata solo questa volta**: copiala ora.
5. Aggiungi l'indirizzo del servizio nel tuo SIG come connessione OGC API – Features, con nome utente e password.

Un livello può essere pubblicato più volte. Ogni pubblicazione è una raccolta a sé.

## Cosa contiene una pubblicazione

- **Righe:** quali righe fornisce la raccolta. Con **Applica il filtro corrente** prendi il filtro che hai al momento sulla lista di questa tabella. Il filtro vale per tutto il progetto, per ogni sottoprogetto. Senza filtro vengono fornite tutte le righe. In un progetto che valida dati, **Solo dati validati** tralascia le righe ancora da validare o restituite, ogni riga secondo il proprio stato (vedi [Validazione](/docs/validation)).
- **Proprietà:** cosa fornisce la raccolta per ogni oggetto. All'inizio è tutto selezionato. Una proprietà che il livello acquista in seguito viene pubblicata solo quando la selezioni qui.

## Bene saperlo

- Chi ha la credenziale vede i dati pubblicati senza un account su promote-species. Ogni credenziale apre tutte le raccolte pubblicate del progetto. Sotto **Accesso** puoi revocare una credenziale in qualsiasi momento.
- Le modifiche ai tuoi dati raggiungono il SIG al prossimo caricamento.
- Eliminare un livello elimina anche le sue pubblicazioni. Vieni avvisato prima.
- Pubblicare funziona anche offline: la raccolta viene fornita non appena la modifica è sincronizzata.
- Preferisci leggere i dati direttamente da un database sul tuo computer e modificarne lì le geometrie? Vedi [Modificare le geometrie con il proprio GIS](/docs/desktop-gis).
