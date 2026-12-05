# Editor tipare DXF

Prototip local cu JavaScript ES modules, Canvas 2D și `dxf-parser`.

```sh
cd dxf-editor
npm install
npm run dev
```

Deschide URL-ul afișat de Vite. Rotița controlează zoomul la cursor; selectează o operație și trage latura, punctul intermediar sau un reper POINT. Poți selecta o latură și introduce o deplasare numerică, apoi verifica previzualizarea înainte de aplicare. Undo/Redo păstrează snapshot-uri ale geometriei.

Importă LINE, ARC, SPLINE nerationale, LWPOLYLINE și POINT în planul XY. Segmentele conexe de pe același strat se reunesc; conturul exterior trebuie închis. Layerele care conțin `CUT`/`CONTUR` sunt contururi, `SEW`/`STITCH` sunt linii de cusătură, `NOTCH`/`POINT` sunt repere, iar `GRAIN` este direcția materialului. Unitățile nespecificate sunt presupuse în mm, cu avertizare. Entitățile necunoscute, găurile și spline-urile raționale sunt respinse explicit; DXF-urile cu blocuri sau alte entități trebuie pregătite în prealabil.

Editarea conturului reproiectează reperele POINT pe perimetru, dar nu actualizează automat liniile de cusătură, reperele LINE sau direcția materialului. Verifică-le manual. Exportul conține toate piesele în mm, cu layere `CUT`, `SEW`, `NOTCH` și `GRAIN`. Nu este un sistem de fabricație validat: verifică întotdeauna geometria și dimensiunile înainte de debitare.

```sh
npm test
npm run build
```
