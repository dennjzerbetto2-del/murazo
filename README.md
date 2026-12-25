# Murazo

Murazo è una whiteboard collaborativa ispirata a Miro, costruita con Next.js, React, Konva e Zustand. Permette di creare board illimitate, disegnare forme, scrivere testo formattato, incollare immagini e organizzare il tutto in frame, con salvataggio automatico su SQLite o PostgreSQL e sincronizzazione in tempo reale tra utenti.

## Funzionalità

- **Board illimitate** con titolo modificabile, elenco delle board e salvataggio automatico incrementale.
- **Sincronizzazione in tempo reale** tra utenti sulla stessa board tramite op log e streaming SSE, con ripresa automatica dopo una disconnessione.
- **Pan e zoom** della tela con rotella del mouse, indipendenti per ogni utente.
- **Post-it** colorati con testo modificabile.
- **Forme**: rettangoli, ellissi e cerchi, con colore di riempimento/bordo, emoticon centrale e testo a lato.
- **Emoji**: selettore con categorie nella toolbar, nelle proprietà di forme/testo/post-it e nei commenti; le emoticon inserite sulla board si ridimensionano insieme al riquadro.
- **Commenti**: thread ancorati alla board con risposte, menzioni `@`, risoluzione, eliminazione da parte dell'autore o dell'admin e sincronizzazione in tempo reale.
- **Testo formattato**: dimensione, grassetto, corsivo, sottolineato, colore e allineamento.
- **Linee e connettori** con stile pieno/tratteggiato/punteggiato, frecce e aggancio alle forme.
- **Disegno a mano libera**: penna, marker, evidenziatore e gomma con colore, spessore, opacità, annulla/ripristina e pulsante "Fine disegno".
- **Frame** per raggruppare visivamente aree della board. Il navigatore salta a un frame o inquadra tutti gli elementi senza spostare la vista degli altri.
- **Annulla/Ripeti sulla board** per spostamenti, testo e post-it. Usa `Ctrl/Cmd + Z` e `Ctrl/Cmd + Shift + Z`. Non sovrascrive una modifica concorrente allo stesso campo; il disegno a mano libera mantiene la propria cronologia.
- **Immagini**: upload, incolla dagli appunti (`Ctrl/Cmd + V`), copia negli appunti (`Ctrl/Cmd + C`), ridimensionamento e spostamento; i file sono salvati nel database.
- **Presenza**: elenco delle sessioni attive sulla board e cursori live con nome e colore. I cursori non vengono salvati nella board.
- **Permessi**: l'amministratore crea le board e può modificare qualsiasi elemento; per impostazione predefinita gli ospiti entrano dal link senza autenticazione e possono creare, modificare ed eliminare solo i propri elementi.
- **Copia e incolla di elementi**: chiunque può copiare un elemento presente sulla board (anche di un altro ospite) e incollarlo come nuova copia di cui diventa proprietario.
- **Selezione multipla** con trasformazione, riordino dei livelli, eliminazione con `Delete`/`Backspace`.
- **Esportazione** della board in SVG (vettoriale) e PDF (una pagina, con immagini incluse) dal menu in alto.

> Nota: gli elementi, l'ordine e il titolo sono sincronizzati in tempo reale; le modifiche concorrenti sullo stesso elemento sono risolte con last-write-wins. La viewport (pan/zoom) resta locale a ogni utente. La presenza usa sessioni con heartbeat; il movimento dei cursori è effimero e non viene inserito nell’op log.

## Stack tecnico

| Area | Tecnologia |
| --- | --- |
| Framework | Next.js 16.5 (App Router, Turbopack) |
| UI | React 19, Tailwind CSS 4 |
| Canvas | Konva 10 + react-konva 19 |
| Stato | Zustand 5 |
| Persistenza | SQLite (`node:sqlite`) o PostgreSQL (`pg`) |
| Sincronizzazione | Op log incrementale + SSE (`EventSource`) |
| Icone | lucide-react |
| ID | nanoid |

## Requisiti

- **Node.js 24+** (consigliato). Il minimo è Node.js 22.5, necessario per `node:sqlite` quando si usa il driver SQLite predefinito.
- **Yarn 1.22** tramite Corepack (`packageManager` è dichiarato in `package.json`).

## Avvio in locale

```bash
corepack enable
corepack yarn install
corepack yarn dev
```

Apri [http://localhost:3000](http://localhost:3000) e accedi con la password amministratore (default `admin`, configurabile con `MURAZO_ADMIN_PASSWORD`). Gli ospiti possono aprire le board pubbliche con il link.

### Accesso con Google (facoltativo)

Murazo funziona senza configurare Google. Se `MURAZO_GOOGLE_CLIENT_ID` è assente o vuota, le board pubbliche non mostrano il selettore. Le board già protette restano bloccate finché si ripristina la configurazione o l’admin disattiva la restrizione.

Crea un [client OAuth di tipo applicazione web](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) e registra le origini JavaScript autorizzate (ad esempio `https://murazo.onrender.com` e `http://localhost:3000`). Imposta `MURAZO_GOOGLE_CLIENT_ID` sul server con l’ID client e riavvia il servizio. In produzione usa HTTPS. Non serve un client secret.

Nella lista delle board, attiva **Solo account Google** sulla singola scheda. L’editor richiede un account Google anche all’admin. Il server verifica il token Google e lo conserva in un cookie HttpOnly fino alla scadenza, poi richiede un nuovo accesso. I permessi degli elementi restano legati all’identità Murazo del browser. L’admin può sempre disattivare il vincolo dalla lista. Le board protette non sono disponibili tramite strumenti e risorse di dettaglio MCP. I template già pubblicati e gli URL diretti delle immagini restano pubblici.

## Script

| Comando | Descrizione |
| --- | --- |
| `corepack yarn dev` | Avvia il server di sviluppo |
| `corepack yarn build` | Build di produzione |
| `corepack yarn start` | Avvia la build di produzione |
| `corepack yarn lint` | Esegue ESLint |
| `corepack yarn typecheck` | Genera i tipi Next.js e controlla TypeScript |
| `corepack yarn test` | Esegue i test di regressione con SQLite temporaneo |

GitHub Actions esegue i test, il controllo dei tipi e la build su ogni pull request e sui push a `main`. Il lockfile di riferimento è `yarn.lock`.

## Configurazione

Variabili d'ambiente opzionali:

| Variabile | Default | Descrizione |
| --- | --- | --- |
| `MURAZO_DB` | `data/murazo.db` | Percorso del database SQLite; accetta anche un URL `postgres://` |
| `MURAZO_DATABASE_URL` | — | URL PostgreSQL (`postgres://...`); se presente ha la precedenza |
| `MURAZO_PG_POOL_MAX` | `10` | Numero massimo di connessioni del pool PostgreSQL |
| `MURAZO_UPLOADS_DIR` | `data/uploads` | Cartella legacy delle immagini già su disco (migrate nel database alla prima lettura) |
| `MURAZO_ADMIN_PASSWORD` | `admin` | Password dell'amministratore (cambiala in produzione) |

Per usare PostgreSQL basta impostare, ad esempio:

```bash
MURAZO_DATABASE_URL=postgres://utente:password@localhost:5432/murazo corepack yarn dev
```

Lo schema viene creato automaticamente al primo avvio. Sia su SQLite sia su PostgreSQL le immagini caricate vengono salvate nel database; gli eventuali file presenti nella vecchia cartella `MURAZO_UPLOADS_DIR` restano leggibili e vengono migrati nel database alla prima richiesta.

I file `.env*` sono ignorati da Git.

## Utenti e permessi

- **Amministratore**: accede da `/` con `MURAZO_ADMIN_PASSWORD`; può creare, rinominare ed eliminare board e modificare qualunque elemento. Il token admin è conservato in `localStorage`.
- **Ospite**: non deve autenticarsi. Alla prima apertura di una board il browser riceve dal server un'identità anonima (`guests`) e la conserva in `localStorage`; da quel momento può aggiungere, modificare ed eliminare solo gli elementi che ha creato.
- **Copia e incolla**: `Ctrl/Cmd + C` copia gli elementi selezionati (anche di altri ospiti) e `Ctrl/Cmd + V` ne crea una copia nella board; la copia appartiene a chi la incolla. Le immagini selezionate vengono copiate anche negli appunti di sistema come PNG.
- **Template**: chiunque può inserire un template nella board; salvataggio, rinomina ed eliminazione dei template sono riservati all'amministratore.
- Gli elementi creati prima dell'introduzione dei proprietari, o privi di `ownerId`, sono considerati dell'amministratore.
- Il controllo è applicato sia lato client (niente trascinamento, modifica o eliminazione degli elementi altrui) sia lato server sull'endpoint delle operazioni.

## Persistenza

- Il driver predefinito è SQLite (`node:sqlite`, modalità WAL); impostando `MURAZO_DATABASE_URL` si passa a PostgreSQL tramite `pg`.
- Entrambi i database contengono le tabelle `boards`, `elements`, `sessions`, `guests`, `board_ops`, `element_tombstones`, `comments`, `comment_tombstones`, `templates` e `uploads`.
- Gli elementi e i thread di commento vengono salvati come JSON; gli elementi hanno anche un indice di profondità (`z`).
- Le modifiche passano da un op log incrementale (`board_ops`): ogni operazione riceve un `seq` monotono, viene applicata in transazione e diffusa agli altri client via SSE.
- Su PostgreSQL le scritture della stessa board sono serializzate con un advisory lock transazionale, equivalente al writer unico di SQLite.
- Le cancellazioni vengono registrate in `element_tombstones` e `comment_tombstones`, così un upsert arrivato in ritardo non può far ricomparire contenuti eliminati.
- Le immagini vengono salvate nel database (`uploads`, colonna binaria `BLOB`/`BYTEA`, max 20 MB) e servite da `/api/uploads/[id]`; nella board viene memorizzato solo l'URL. I file legacy nella vecchia cartella `MURAZO_UPLOADS_DIR` vengono letti come fallback e migrati nel database alla prima richiesta.
- La cartella `data/` (database SQLite ed eventuali upload legacy) è esclusa dal repository.

## Sincronizzazione

- Il client confronta lo stato Zustand prima/dopo ogni modifica e invia solo le operazioni necessarie (upsert, delete, ordine, titolo), con batching ogni ~80 ms.
- Il server assegna un `seq` a ogni operazione e la trasmette agli altri client tramite `GET /api/boards/[id]/events` (SSE).
- In caso di riconnessione il client riprende dall'ultimo evento ricevuto (`Last-Event-ID`); il server replica le operazioni perse leggendole da `board_ops`.
- In caso di errore di rete le operazioni restano in coda e vengono ritentate; alla chiusura della pagina viene tentato un invio `keepalive`.
- I conflitti sono risolti per elemento con last-write-wins; l'eliminazione di una forma scollega le linee collegate anche lato server.
- Il fan-out SSE è in memoria: l'architettura presuppone una singola istanza Node. L'op log non viene ancora compattato.

## API

| Metodo | Endpoint | Descrizione |
| --- | --- | --- |
| `POST` | `/api/admin/login` | Login amministratore, restituisce il token |
| `GET` | `/api/admin/session` | Verifica il token amministratore |
| `POST` | `/api/guests` | Crea o riconferma l'identità anonima di un ospite |
| `GET` | `/api/boards` | Elenco delle board (solo admin) |
| `POST` | `/api/boards` | Crea una board (solo admin) |
| `POST` | `/api/google` | Verifica la credenziale Google e imposta il cookie |
| `PATCH` | `/api/boards/[id]` | Imposta `googleOnly` (booleano, solo admin) |
| `GET` | `/api/boards/[id]` | Dettaglio board con elementi, commenti, viewport, timer e `rev` |
| `PUT` | `/api/boards/[id]` | Salvataggio legacy dell'intera board con aggiornamento realtime (solo admin) |
| `DELETE` | `/api/boards/[id]` | Elimina una board (solo admin) |
| `POST` | `/api/boards/[id]/ops` | Invia un batch di operazioni incrementali (richiede token admin o ospite) |
| `GET` | `/api/boards/[id]/events` | Stream SSE delle operazioni (`?since=` o `Last-Event-ID`) e dei cursori effimeri |
| `POST` | `/api/boards/[id]/cursors` | Aggiorna o nasconde il cursore con il token di una sessione attiva |
| `GET` | `/api/boards/[id]/sessions` | Sessioni attive sulla board |
| `POST` | `/api/boards/[id]/sessions` | Crea una sessione |
| `PATCH` | `/api/sessions/[id]` | Heartbeat della sessione |
| `DELETE` | `/api/sessions/[id]` | Chiude la sessione |
| `POST` | `/api/uploads` | Carica un'immagine e la salva nel database |
| `GET` | `/api/uploads/[id]` | Serve un'immagine caricata dal database |
| `POST` | `/api/mcp` | Endpoint MCP (JSON-RPC 2.0, Streamable HTTP) per client LLM |

## API MCP per LLM

Murazo espone un server MCP (Model Context Protocol) su `/api/mcp` con trasporto Streamable HTTP: le richieste JSON-RPC 2.0 viaggiano in `POST` (singole o in batch), `GET` con `Accept: text/event-stream` apre uno stream SSE opzionale e `DELETE` chiude la sessione. L'endpoint è pensato per essere configurato come server MCP remoto in un client LLM.

Autenticazione tramite `Authorization: Bearer <token>`:

- **token amministratore** da `POST /api/admin/login` con `{ "password": "..." }`;
- **token ospite** da `POST /api/guests` (stessi permessi di un ospite dell'editor: può modificare solo i propri elementi e commenti).

La scoperta (`initialize`, `tools/list`, `resources/list`) funziona anche senza token; gli strumenti che richiedono permessi rispondono con `isError: true` e un messaggio esplicativo. Gli strumenti:

| Area | Strumenti |
| --- | --- |
| Board | `list_boards`, `get_board`, `create_board`, `delete_board`, `update_board_title` |
| Elementi | `upsert_element`, `delete_element`, `reorder_elements` |
| Commenti | `list_comments`, `add_comment`, `reply_to_comment`, `resolve_comment`, `delete_comment` |
| Template | `list_templates`, `get_template`, `create_template`, `rename_template`, `delete_template` |
| Timer | `start_timer`, `stop_timer` |
| Immagini | `upload_image` (base64, restituisce l'URL da usare in `upsert_element`) |

Sono disponibili anche risorse MCP in sola lettura: `murazo://board/{id}`, `murazo://template/{id}` e `murazo://boards` (solo admin). Le modifiche passano dall'op log e vengono pubblicate via SSE agli utenti connessi alla board.

Esempio di verifica:

```bash
curl -s http://localhost:3000/api/mcp \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <token-admin-o-ospite>' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Esempio di configurazione per un client che supporta Streamable HTTP:

```json
{
  "mcpServers": {
    "murazo": {
      "type": "http",
      "url": "http://localhost:3000/api/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

## Struttura del progetto

```text
src/
  app/
    page.tsx                 # Home con elenco e creazione board
    board/[id]/              # Vista board, sincronizzazione e presence
    api/                     # Route handler delle API
    layout.tsx
    globals.css
  components/
    canvas/CanvasBoard.tsx   # Stage Konva, strumenti, rendering elementi
    ui/Toolbar.tsx           # Selezione strumenti
    ui/DrawingToolbar.tsx    # Strumenti di disegno (penna, marker, evidenziatore, gomma)
    ui/PropertiesPanel.tsx   # Proprietà dell'elemento selezionato
    ui/BoardHeader.tsx       # Titolo, stato salvataggio, sessioni
    ui/CommentsLayer.tsx     # Pin e popover dei commenti
    ui/EmojiPicker.tsx       # Selettore emoji condiviso
  lib/
    db.ts                    # Data layer async: board, elementi, commenti, sessioni, ospiti e op log
    db-driver.ts             # Interfaccia comune dei driver database
    db-sqlite.ts             # Driver SQLite (node:sqlite)
    db-postgres.ts           # Driver PostgreSQL (pg)
    board-sync.ts            # Diff dello store, coda op, SSE client
    board-events.ts          # Fan-out SSE in memoria
    board-auth.ts            # Risoluzione del principal admin/ospite
    admin-auth.ts            # Password e token dell'amministratore
    guest-identity.ts        # Identità anonima persistente dell'ospite
    ownership.ts             # Proprietà degli elementi e permessi
    element-clipboard.ts     # Appunti interni per copiare/incollare elementi
    line-geometry.ts         # Geometria condivisa di forme e linee
    drawing.ts               # Stili e geometria dei tratti liberi (gomma inclusa)
    uploads.ts               # Upload immagini su database (con fallback legacy su disco)
    mcp/protocol.ts          # Tipi, errori JSON-RPC e costanti MCP
    mcp/server.ts            # Strumenti, risorse e dispatch del server MCP
    boards-client.ts         # Client API delle board
    images-client.ts         # Appunti e upload immagini
  store/useBoardStore.ts     # Stato Zustand della board
  store/useDrawingStore.ts   # Strumenti e cronologia locale del disegno
  types/                     # Tipi degli elementi, delle API e della sync
data/                        # SQLite e upload legacy (ignorata da Git)
logo/logo.jpg                # Logo sorgente
public/logo.png              # Logo usato dall'app
```

## Aggiungere un nuovo tipo di elemento

1. Aggiungi il tipo in `src/types/index.ts` e includilo nell'unione `CanvasElement`.
2. Aggiungi lo stato e le azioni necessarie in `src/store/useBoardStore.ts`.
3. Aggiungi il rendering in `src/components/canvas/CanvasBoard.tsx`.
4. Aggiungi lo strumento in `src/components/ui/Toolbar.tsx`.
5. Aggiungi i controlli in `src/components/ui/PropertiesPanel.tsx`.

## Licenza

[MIT](./LICENSE)
