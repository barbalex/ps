# Analizzare i dati con lo strumento che preferisci

Quanti controlli abbiamo registrato quest’anno? Quali siti abbiamo visitato più spesso? L’esempio qui sotto mostra come rispondere con Microsoft Excel o LibreOffice Calc senza cambiare nulla nell’app. Basta poter consultare i dati: non servono conoscenze di GIS o SQL. Se preferisci R, Python o Power BI, trovi queste alternative più avanti.

## A chi può servire?

- **A chi coordina il lavoro sul campo**, per confrontare le visite per sito e anno prima di pianificare la stagione successiva.
- **A chi è responsabile di una specie o di un progetto**, per riutilizzare il grafico del rapporto annuale anziché ricostruirlo ogni anno da un nuovo file.
- **A chi conosce le tabelle pivot**, per provare filtri e raggruppamenti senza far modificare un grafico condiviso nell’app.

Per una **domanda occasionale**, la soluzione più semplice è un’[esportazione per foglio di calcolo](/docs/exports): apri il file `.xlsx` o `.ods`. Per un **rapporto periodico** puoi collegare il foglio al [compagno PS GIS](/docs/desktop-gis). La query, la tabella pivot e il grafico restano nella cartella di lavoro; la volta successiva basta aggiornare i dati.

## Esempio: rappresentare il numero di controlli per anno

1. Avvia il compagno sullo stesso computer, accedi e attendi che i dati siano aggiornati. In **Connessioni** trovi host, porta, database, utente e password. Usa questa password, non quella dell’app.
2. Collega il foglio di calcolo:
   - **Excel per Windows:** in **Dati → Recupera dati → Da database**, scegli **PostgreSQL** se la tua edizione lo offre. Inserisci il server come `host:porta`, poi il database e le sue credenziali. Scegli un livello dei controlli nello schema `gis`. Con **Trasforma dati** mantieni `check_id`, `date` e `place`, poi scegli **Chiudi e carica**. Consulta la [guida di Microsoft](https://learn.microsoft.com/it-it/power-query/connectors/postgresql) per i driver necessari.
   - **LibreOffice Calc:** in **Base** crea un documento di database collegato a un database **PostgreSQL** esistente. Inserisci i parametri, registra il database in LibreOffice e salva il file `.odb`. Crea una query su un livello dei controlli nello schema `gis` selezionando `check_id`, `date` e `place`. In Calc apri **Visualizza → Sorgenti dati** e trascina la query salvata sul foglio. Vedi la [guida di LibreOffice](https://help.libreoffice.org/latest/it/text/sdatabase/dabawiz02pgsql.html).
3. Crea una tabella pivot. Metti `date` nelle righe, raggruppa le date per anno e scegli il **conteggio** di `check_id` nei valori. Mostra separatamente i controlli senza data. Aggiungi `place` come filtro per esaminare un sito. Crea un grafico a colonne con i conteggi.
4. La stagione successiva lascia sincronizzare il compagno, aggiorna la query in Excel o l’intervallo importato in Calc, poi aggiorna la tabella pivot.

**Che cosa conta il grafico?** Un livello comprende un sottoprogetto, un livello di luogo e un tipo di geometria. Da un livello di punti restano esclusi i controlli senza punto, compresi quelli senza geometria. Per contarli tutti, usa invece un’esportazione basata sulla tabella dei controlli. Più controlli indicano più visite registrate, non necessariamente più individui di una specie.

**Che cosa rimane nel file?** Le righe importate sono copie. Modificare una cella non cambia i dati nell’app. Revocare un diritto di accesso non ritira una cartella di lavoro già salvata. Se vuoi condividere solo il grafico, invia il grafico anziché il file con i dati di origine e i parametri di connessione.

Questi percorsi usano la connessione PostgreSQL delle applicazioni desktop. Né Excel né Calc sono ancora stati verificati dall’inizio alla fine con il compagno.

## Quando conviene un altro strumento?

- **R / RStudio Desktop** è adatto a chi si occupa di ecologia e vuole ripetere un’analisi statistica e rigenerare le figure per un rapporto. [RPostgres](https://rpostgres.r-dbi.org/) collega R a PostgreSQL; lo script documenta quali controlli hai incluso.
- **Python / Jupyter** è utile per combinare i rilievi con altri dati, per esempio un file meteorologico locale. Un notebook può [leggere una query in pandas](https://pandas.pydata.org/docs/reference/api/pandas.read_sql_query.html) tramite una connessione PostgreSQL di SQLAlchemy e mostrare il calcolo accanto al grafico.
- **Power BI Desktop** è adatto a chi coordina un progetto e vuole un rapporto con filtri interattivi per sito e anno. Il [connettore PostgreSQL](https://learn.microsoft.com/it-it/power-query/connectors/postgresql) permette di importare le colonne utili.

Sono possibilità da provare, non programmi verificati con il compagno. Avvia il programma o il kernel del notebook **sul computer che esegue il compagno**. Un notebook o un cruscotto ospitato online non può raggiungere il `localhost` di quel computer. Pubblicare un rapporto può rendere pubblici anche i dati che contiene.

## Interrogare i dati con un agente IA

Conosci la domanda sul lavoro di campo, ma non sai come tradurla in SQL? Un agente IA può preparare una query e creare un grafico dai risultati. L’accesso non è automatico: configura sul tuo computer uno strumento PostgreSQL con i parametri indicati in **Connessioni** nel compagno. Non incollare la password nella chat. Scegli uno strumento che consenta solo la lettura e controlla la query prima di eseguirla.

Per esempio: *«Quanti controlli sono stati registrati ogni anno in questo livello? Mostrami prima la query. Restituisci solo anni e conteggi, indica a parte i controlli senza data e crea un grafico a colonne.»* Verifica il totale di un anno con un tuo conteggio prima di usare il grafico in un rapporto.

Lo strumento può funzionare sul tuo computer mentre il modello di IA viene eseguito nel cloud. In tal caso i risultati possono essere inviati al fornitore. Per dati riservati, come le località di specie sensibili, usa una soluzione interamente locale. In alternativa, fornisci all’agente soltanto esempi di nomi di colonne ed esegui tu la query proposta.
