# Qax 3D — Açıq Dünya Oyunu (Azərbaycan)

Azərbaycanın **Qax** şəhərinin real coğrafi məlumatlar əsasında qurulmuş **Three.js + TypeScript + Vite** 3D açıq dünya brauzer oyunu (miqyas: `1 vahid = 1 metr`, masaüstü və mobil toxunma dəstəyi).

## Mərhələlər
- [x] **Mərhələ 1:** 1×1 km real relyef (16 çank + Böyük Qafqaz fonu), 202 OSM yolu (27 real küçə adı), parklar, su obyektləri, real küçə adları olan minimap və tam xəritə.
- [x] **Mərhələ 2:** 74 OSM binasının ekstruziyası (maili relyefə oturan kürsü, maili/parapet damlar, Cümə Məscidi günbəzi), 3 səviyyəli çank LOD, 2D toqquşma mühərriki və bina inspektoru.
- [x] **Mərhələ 3:** Üçüncü şəxs animasiyalı personaj (yerimə, qaçış, tullanma), sürülən **AZ 34-AA-034** avtomobili (Copernicus DEM yamac fizikası, 4 təkər asqısı, faralar, bina toqquşmaları, spidometr), minimap-da avtomobil işarəsi və tam mobil toxunma idarəetməsi.
- [ ] **Mərhələ 4:** `/refs` fotolarından PBR fasad/dam materialları, instanced ağaclar, gündüz/gecə dövrü və kölgələr.

## Məlumat Mənbələri və Kreditlər (Yalnız Real Açıq Mənbələr)
- **Xəritə, yollar, binalar, parklar, su və POI:** Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL 1.0), fetched via Overpass API (`overpass.openstreetmap.fr`) and Nominatim.
- **Relyef (DEM):** Copernicus DEM GLO-30 (DGED 2023_1) — © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; accessed via OpenTopography archive.
- **Fasad və abidə istinadları:** `/refs` qovluğundakı istifadəçi fotoları (Google Maps / Street View istifadə edilmir).

## Yerli İşə Salma
```bash
npm install
python3 scripts/build_world_data.py
npm run dev
```
