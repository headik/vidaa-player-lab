# Etapa B – přehrávací testy (odděleno, nespouští se)

Etapa B není součástí automatického běhu `index.html` a zatím neobsahuje žádné URL streamů ani licenčních serverů. Po vyhodnocení Etapy A ji lze samostatně doplnit legálními veřejnými demo streamy a připnutou verzí přehrávače, například Shaka Player kompatibilní s Chromium 111.

Před prvním testem je nutné ověřit původ a podmínky použití každého streamu a licence. EME test smí používat jen veřejně určený demo obsah a jeho demo licenční endpoint. Nebudou použity Vodafone streamy, tokeny ani neveřejné endpointy.

Plán odděleného modulu:

- bez DRM: HLS a DASH demo streamy;
- s DRM: pouze veřejně zveřejněné Widevine/PlayReady testovací streamy s odpovídající licencí;
- zaznamenat události MediaKeys, chyby frameworku a media elementu, rozměry videa, čas a buffer;
- žádné automatické spuštění a žádné ukládání přihlašovacích údajů.

Dokud nebudou zdroje streamů a jejich podmínky ověřeny, přehrávací testy zůstávají vypnuté.
