# Usare le mappe offline

_Ultimo aggiornamento: 2 dic 2026_

---

## A cosa serve

Offline, la mappa perde tutto ciò che carica dalla rete tile per tile: la mappa di sfondo, i tuoi livelli di tile, i tuoi livelli WMS e WFS. I tuoi livelli e i livelli vettoriali caricati funzionano senza connessione – sono già sul tuo dispositivo. Con le mappe offline scarichi un'area di mappa insieme ai livelli di cui hai bisogno.

## Scaricare un'area

1. Apri la mappa e spostala e ingrandiscila finché non mostra l'area che ti serve offline. L'area è sempre quella che vedi attualmente.
2. Nel menu dei livelli, apri la sezione **Mappe offline** e scegli **Scaricare un'area di mappa**. Il menu passa alla vista **Mappe offline** con le schede **Scaricare** e **Scaricate**. La mappa resta visibile: spostarla e zoomarla cambia l'area, e i numeri nel menu si ricalcolano di volta in volta.
3. Nella scheda **Scaricare**:
   - **Nome**: la data di oggi per impostazione predefinita. Cambialo se ti servono più aree.
   - **Livelli**: ogni livello che può essere scaricato, con una casella di controllo e un livello di zoom tutto suo. I livelli attivi sulla mappa sono già selezionati, la mappa di sfondo compresa. I livelli WMS ne fanno parte quando il loro servizio consente il download; la loro dimensione e durata vengono misurate su cinque tile dell'area. Anche i livelli WFS: i loro oggetti vengono contati per l'area, e dimensione e durata ne sono stimati.
   - **Fino al livello**: fino a dove viene caricato il livello. Accanto c'è quanto costa l'area a quel livello: tile, dimensione e durata stimata. **Mostrare i livelli** elenca ogni livello con i metri per pixel, le tile e il totale fino a lì.
   - Sotto: il budget dei fornitori che ne hanno uno, lo spazio libero del dispositivo e il totale.
4. Scegli **Scaricare**. L'avanzamento appare come notifica e la vista passa a **Scaricate**.

## Scegliere bene i livelli

Il livello decide quanti dettagli vedi offline – e quanto grande diventa il download. Ogni livello mostra quattro volte più tile del precedente.

| Livello | Metri per pixel | Cosa riconosci |
| ------- | --------------- | -------------- |
| 14      | 6.5             | villaggi, strade principali, campi |
| 16      | 1.6             | singoli edifici, sentieri |
| 17      | 0.8             | singoli alberi |
| 18      | 0.4             | dettagli degli edifici |

Per un'area di 10 km × 10 km, un livello conta circa 880 tile fino al livello 16 (circa 22 MB), circa 3'300 fino al livello 17 (82 MB) e circa 12'700 fino al livello 18 (317 MB). Ecco perché un livello inizia al livello 17 e un'immagine aerea al livello 18. Oltre il livello scaricato puoi comunque ingrandire: la mappa ingrandisce le tile dell'ultimo livello scaricato, fino a tre livelli.

## Mappe di base in Svizzera e all’estero

Ognuna delle otto mappe di base abbina una carta svizzera a una carta dei paesi vicini. In Svizzera puoi scegliere la carta nazionale a colori, in grigio, scura o invernale, la carta TLM a colori o in grigio, il rilievo o l’immagine aerea. La carta svizzera si ferma al confine nazionale, anche quando una tile attraversa il confine. Al di là del confine vedi OpenStreetMap, CARTO oppure, per le immagini aeree, Esri. Puoi scegliere le immagini aeree anche senza chiave Esri: in Svizzera vedi quelle di swisstopo, altrove OpenStreetMap.

Le carte TLM e il rilievo compaiono dal livello 9. Poiché sono trasparenti, sotto di esse viene mostrata anche la carta del fornitore usato all’estero. Sotto il livello 9 vedi solo la carta di quel fornitore. Le altre carte svizzere sono opache: servono entrambe le fonti solo per le tile a cavallo del confine. Il download conta le tile per fornitore; solo quelle di CARTO o di Esri incidono sui rispettivi budget.

Anche per un’area nel cuore della Svizzera, una tile a un livello di zoom basso può attraversare il confine e richiedere entrambe le fonti. Ogni fonte mantiene il proprio livello massimo: fuori dalla Svizzera CARTO arriva al livello 20, anche se la carta svizzera si ferma al 19.

## Budget

Alcuni fornitori contano ogni tile come richiesta, e la quota dell'app è condivisa da tutti gli utenti. Per questo un download limita questi fornitori (oggi CARTO ed Esri) a 20'000 tile per area. La riga sotto i livelli mostra quanto ne usa l'area, e **Perché?** lo spiega. Se il budget è superato, **Scaricare** resta disattivato finché non abbassi un livello o riduci l'area. I fornitori gratuiti come swisstopo non hanno budget: lì il limite è solo lo spazio libero del dispositivo.

## Sul terreno

- Le tile scaricate vengono sempre dal dispositivo, online o no. Sono subito lì e non costano dati.
- Un livello WMS viene richiesto prima al server quando sei online – le sue immagini cambiano (parcelle, zone di protezione). Offline, con una connessione instabile o quando il server non risponde, la mappa lo mostra dal dispositivo.
- Un livello WFS mostra offline i suoi oggetti scaricati, con le loro informazioni: un clic apre le proprietà come online. Fuori dalle aree scaricate un livello WFS non mostra nulla offline.
- Senza connessione, una nota in alto sulla mappa indica **Offline** e nomina l'area in cui ti trovi. I contorni delle aree scaricate vengono mostrati. Fuori da esse la mappa resta vuota.
- Con una connessione instabile succede lo stesso da sé: la mappa mostra **Connessione instabile**, prende ciò che può dal dispositivo e non carica la linea con tile.
- L'interruttore **Caricare le mappe solo da questo dispositivo** (in alto nella vista Mappe offline) tiene la mappa completamente fuori dalla rete, qualunque sia la connessione. Sul terreno risparmia dati e batteria.

## Gestire

La scheda **Scaricate** elenca ogni area con la sua dimensione, la sua età e i livelli con i loro livelli di zoom.

- **Mostrare** zooma la mappa sull'area. Se la mappa di sfondo attuale non ha tile scaricate lì ma l'area ne ha un'altra, ti verrà chiesto di attivarla.
- **Aggiornare** recupera le tile cambiate presso il fornitore. Richiede una connessione.
- **Rimuovere** elimina l'area dal dispositivo e libera lo spazio.
- Un download interrotto può essere ripreso con **Continua**.
- **Livello modificato – aggiornare** indica che la configurazione di un livello è cambiata dal download (ad esempio la trasparenza di un livello WMS). **Aggiornare** scarica di nuovo il livello così com'è configurato oggi.

## Fornitori propri

Quando aggiungi un livello di tile, il **+** (Aggiungere un livello di tile) propone sotto **Fornitori** voci già pronte: le carte nazionali di swisstopo a colori, in grigio e invernali, le carte TLM a colori e in grigio, il rilievo e le immagini aeree, oltre a CARTO, alle immagini aeree di Esri e a MapTiler. Compilano il modello di URL, l'attribuzione e le impostazioni offline. Per quelli a pagamento, metti la tua chiave API al posto di `{key}`. Con una chiave tua paghi tu stesso e decidi tu il budget. La chiave fa parte dell'URL ed è visibile a tutti i membri del progetto: limitala a promote-species.app nella dashboard del fornitore. Se un livello contiene una chiave dell'app, il budget dell'app vale in ogni caso.

Cosa è permesso offline si imposta nella scheda Configurazione di un livello di tile e nel modulo di un servizio WMS o WFS, sotto **Mappe offline**:

- **Download consentito**: il livello può essere scaricato? Predefinito: no.
- **Durata della cache (giorni)**: per quanto tempo le tile possono restare su un dispositivo. Vuoto: illimitato.
- **Zoom max. per i download offline**: impostalo solo se il fornitore limita il livello.
- **Budget (tile per area)**: il fornitore addebita per tile? Allora limita qui.

Verifica che il tuo fornitore consenta il download. Il server di tile di OpenStreetMap vieta l’uso offline. Se una mappa usa OpenStreetMap all’estero o sotto una carta svizzera, non puoi scaricare quelle tile, ma puoi comunque scaricare la carta svizzera di swisstopo.

Se un fornitore non consente all'app di leggere le sue tile, il suo livello non può essere scaricato – resta visibile sulla mappa e la vista lo segnala.

I livelli WMS si scaricano come i livelli di tile: con **Download consentito** nel modulo del servizio WMS compaiono nella scheda **Scaricare**. Un WMS calcola ogni tile su richiesta, per questo un download prende solo due tile alla volta per servizio – un'area grande richiede tempo, la durata stimata è indicata accanto. I livelli WFS compaiono nella scheda **Scaricare** non appena nel modulo del servizio WFS è attivato **Download consentito**. L'app chiede al servizio quanti oggetti contiene l'area e ne stima dimensione e durata; scarica gli oggetti in più richieste, così anche un'area grande non diventa mai un'unica risposta enorme. Più di 50'000 oggetti in un'area non vengono scaricati – riduci l'area o escludi il livello.

## Bene a sapersi

- **Alcune mappe scadono.** CARTO consente le tile sul dispositivo solo per 30 giorni. L'app aggiorna da sé queste aree quando sono in scadenza e sei online. Altrimenti vengono rimosse dopo 30 giorni; scaricale di nuovo con **Aggiornare**.
- **Installa l'app** sulla schermata iniziale. Senza installazione il browser può eliminare i dati dopo una settimana senza utilizzo.
- **Disconnettersi elimina** tutte le mappe scaricate insieme agli altri dati locali.
- **Tieni l'app aperta durante il download.** Un download interrotto può essere ripreso più avanti.
- Le informazioni che ottieni facendo clic su un livello WMS richiedono sempre una connessione.
- **I livelli WFS vengono contati per area.** Il numero accanto al livello è quello che il servizio dichiara per l'area; quando l'area cambia, viene ricontato.
