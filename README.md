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

## Cornici

Nella cartella `modelli-cornici` ci sono i modelli con le misure giuste.
La parte trasparente è dove va la foto; il resto (bianco, logo, scritte) si può modificare a piacere.
Il file deve essere **PNG con trasparenza**.

| Tipo | Misura |
|---|---|
| Foto singola | 1800 × 1200 |
| Striscia da 3 | 1200 × 2701 |
| Striscia da 4 | 1200 × 3488 |
