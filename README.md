# VIDAA DRM & Player Lab

Statická read-only aplikace pro Etapu A, verze `0.3.0`. Neobsahuje backend, streamy, licence ani externí závislosti.

## Diagnostika

- Prostředí browseru včetně `isSecureContext` a pouze původu URL (`origin`, bez cesty, query a fragmentu).
- MSE a HTML5 video se vyhodnocují odděleně: samostatná dostupnost `MediaSource.isTypeSupported()`, samostatný výsledek pro každý MIME typ a samostatný `HTMLVideoElement.canPlayType()`.
- HLS je testováno pouze přes `canPlayType()` jako nativní HTML5 video.
- fMP4 položka je pouze MIME/codec probe pro MP4 segmenty. Netestuje DASH manifest ani přehrávání.
- EME volá pouze `requestMediaKeySystemAccess()`. Nevolá `createMediaKeys()`, nevytváří session, nepožaduje licenci a nepřehrává média.
- Použitá PlayReady ID: `com.microsoft.playready.recommendation`, `com.microsoft.playready.recommendation.3000` a oddělený legacy experiment `com.microsoft.playready`.
- EME obsahuje zvláštní audio-only, video-only a audio+video konfigurace. Widevine zkouší odděleně audio `SW_SECURE_CRYPTO` / video `SW_SECURE_DECODE` a audio `HW_SECURE_CRYPTO` / video `HW_SECURE_ALL`.
- PlayReady robustness pokusy zkouší samostatně pro audio a video. Kombinovaná konfigurace nastavuje robustness jen videu a audio nechává bez požadavku. Tyto pokusy jsou experimentální.
- Přijaté ID ani konfigurace nedokazují security level.
- EME se při nepotvrzeném secure contextu přeskočí s varováním. Takový výsledek není považován za nepodporu DRM.

Každý EME výsledek uchová požadovanou konfiguraci, přijatou konfiguraci (pokud existuje), klasifikaci a přesný název/zprávu chyby. Odmítnutí je varování, ne definitivní důkaz chybějící podpory.

## Ovládání a export

Všechny ovládací prvky jsou dostupné z klávesnice/dálkového ovladače. Během běhu se zobrazuje stav a počet dokončených testů. Opakované spuštění začne s čistými výsledky. Po dokončení lze otevřít Report Mode: souhrnná stránka a přehledné stránky po nejvýše šesti výsledcích. Report čte pouze výsledky aktuálního běhu v paměti. Zobrazuje prostředí, MSE/HTML5 video, HLS, Widevine, PlayReady a MediaCapabilities včetně požadované a přijaté konfigurace a přesných chyb. JSON export a kompletní protokol zůstávají dostupné.

Export JSON obsahuje verzi aplikace, čas, prostředí a výsledky. JSON se vytváří a stahuje lokálně. Report ani export nic neodesílá na server.

## Spuštění

Otevřít `index.html` na HTTPS hostingu. Pro EME je potřeba secure context. Nasazení nebylo provedeno. Etapa B zůstává samostatná v `stage-b/`, není importována a tlačítko přehrávání zůstává vypnuté.
