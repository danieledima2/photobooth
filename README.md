# Photobooth

App Android per fare un photobooth con un **tablet Android** (Doogee U11) e una **Sony A7II** collegata via Wi-Fi.

- Anteprima dal vivo della fotocamera sullo schermo del tablet
- **Foto singola** oppure **striscia da 3 o 4 foto**
- Conto alla rovescia con suoni e flash
- **Cornice / logo** sopra le foto (PNG con la zona trasparente)
- Le foto finite vengono salvate nella **Galleria del tablet**, nella cartella *Pictures/Photobooth*
- Le foto originali a piena risoluzione restano sulla scheda SD della fotocamera

## Scaricare l'app sul tablet

Ogni volta che aggiorni il progetto, GitHub crea l'app da solo (in circa 5 minuti).
Dal tablet apri questo indirizzo e installa il file:

**https://github.com/danieledima2/photobooth/releases/download/ultima/Photobooth.apk**

(La prima volta Android chiede di consentire l'installazione da Chrome: accetta.)

## Prima di ogni evento

1. Sulla Sony: **Menu → Applicazione → Controllo remoto intell. incorporato**
2. Sul tablet: Wi-Fi → collegati alla rete **DIRECT-…** della fotocamera
   (se Android avvisa che "non c'è internet", scegli di **restare collegato**)
3. Apri l'app **Photobooth**: in alto a destra deve comparire *Fotocamera pronta*

## Impostazioni

**Tieni premuto per 3 secondi l'angolo in alto a sinistra** dello schermo.
Da lì cambi titolo, sottotitolo, secondi del conto alla rovescia, numero di foto della striscia, colore, cornici e codice PIN.

## Logo, cornice e striscia

Dalle impostazioni puoi caricare il **logo** (meglio un PNG con sfondo trasparente) e scegliere posizione e grandezza,
scegliere **spessore e colore della cornice**, la fascia in basso con titolo e data,
e se la striscia è da **3 foto, 4 foto o a scelta degli ospiti**.

## Dove salvare le foto

In impostazioni → *Dove salvare le foto* → **Scegli cartella…** puoi indicare qualsiasi cartella del tablet o della scheda SD.

## QR code per scaricare le foto

Dopo ogni foto compare un QR code. Le foto vengono caricate nel repository
[photobooth-foto](https://github.com/danieledima2/photobooth-foto) appena il tablet ha internet
(durante l'evento il Wi-Fi è occupato dalla fotocamera, quindi di solito alla fine).
Gli ospiti aprono il link quando vogliono: se la foto non è ancora online, la pagina li avvisa e la mostra appena arriva.

Serve una **chiave GitHub** (token) da incollare una sola volta nelle impostazioni dell'app:
GitHub → Settings → Developer settings → Personal access tokens → *Fine-grained tokens* → Generate new token,
con accesso solo al repository *photobooth-foto* e permesso **Contents: Read and write**.

## Cornici PNG personalizzate

Nella cartella `modelli-cornici` ci sono i modelli con le misure giuste.
La parte trasparente è dove va la foto; il resto (bianco, logo, scritte) si può modificare a piacere.
Il file deve essere **PNG con trasparenza**.

| Tipo | Misura |
|---|---|
| Foto singola | 1800 × 1200 |
| Striscia da 3 | 1200 × 2701 |
| Striscia da 4 | 1200 × 3488 |
