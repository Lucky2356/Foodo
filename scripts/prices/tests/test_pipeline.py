"""Price workflow logic without network: robots rules, offer parsing, Rosstat sheet, publishing."""

from __future__ import annotations

import json
from pathlib import Path

from scripts.prices import magnit, publish, rosstat, run
from scripts.prices.common import Fetcher, FetchError, robots_allows, robots_rules
from scripts.prices.run import source_entry

ROOT = Path(__file__).resolve().parents[3]
CITIES = json.loads((ROOT / "shared/data/geo/cities.json").read_text(encoding="utf-8"))[
    "cities"
]
PRODUCTS = {
    p["id"]: p
    for p in json.loads(
        (ROOT / "shared/data/products.json").read_text(encoding="utf-8")
    )["products"]
}

ROBOTS = """
User-agent: Yandex
Disallow: /

User-agent: *
Allow: *.js
Disallow: /*search
Disallow: *sortBy=
Disallow: /*?$
Allow: /catalog/*?page=
"""


def test_robots_rules_follow_the_star_group_and_longest_match() -> None:
    rules = robots_rules(ROBOTS)
    assert robots_allows(rules, "https://magnit.ru/catalog/4998-ryba")
    assert not robots_allows(rules, "https://magnit.ru/catalog?sortBy=price")
    assert not robots_allows(rules, "https://magnit.ru/search?q=x")
    assert not robots_allows(rules, "https://magnit.ru/catalog/1?")
    assert robots_allows(rules, "https://magnit.ru/catalog/1?page=2")
    assert not robots_allows(
        robots_rules(ROBOTS, "Yandex"), "https://magnit.ru/catalog/"
    )


def test_package_and_product_parsing() -> None:
    assert magnit.parse_package("Треска Borealis филе без кожи 300г") == (
        300,
        "g",
        False,
    )
    assert magnit.parse_package("Молоко Домик в деревне 3,2% 0,9 л") == (
        0.9,
        "l",
        False,
    )
    assert magnit.parse_package("Креветки Магнит Королевские цена за 1кг") == (
        1,
        "kg",
        True,
    )
    assert magnit.parse_package("Яйца куриные С1 10шт") == (10, "pcs", False)
    assert magnit.parse_package("Набор без веса") is None
    assert magnit.match_product("Картофель мытый 2кг") == "potato"
    assert magnit.match_product("Картофель фри замороженный 750г") is None
    assert magnit.match_product("Молоко Простоквашино 3,2% 930мл") == "milk"
    assert magnit.match_product("Молоко сгущенное 3,2% 380г") is None
    assert (
        magnit.match_product("Треска Borealis филе без кожи без кости 300г")
        == "cod_fillet"
    )
    assert magnit.match_product("Икра мойвы с копченым лососем 180г") is None


def test_median_offer_is_a_real_offer_with_base_unit_conversion() -> None:
    offers = [
        {"name": "Молоко А 3,2% 1л", "price": "100", "url": "a"},
        {"name": "Молоко Б 2,5% 0,9л", "price": "81", "url": "b"},
        {"name": "Молоко В 3,2% 930мл", "price": "120", "url": "c"},
        {"name": "Кефир 1% 900г", "price": "90", "url": "k"},
    ]
    chosen = magnit.choose(PRODUCTS, offers)
    assert (
        chosen["milk"]["url"] == "a" and chosen["milk"]["_count"] == 3
    )  # 0.100 ₽/мл is the median of 0.090, 0.100, 0.129
    # Kefir is measured in ml: 900 g ÷ 1.03 g/ml
    assert chosen["kefir"]["_package"] == (900, "g", False)
    assert (
        magnit.to_base(PRODUCTS["kefir"], 900, "g")
        == 900 / PRODUCTS["kefir"]["density_g_ml"]
    )


def test_rosstat_sheet_regions_cities_and_missing_values() -> None:
    rows = [
        ("К содержанию",),
        ("Код территории", "Наименование территории", "2501", "1501", "1111", "9999"),
        ("", "", "Картофель, кг", "Яйца куриные, 10 шт.", "Молоко, л", "Пиво, л"),
        ("643", "Российская Федерация", 50.0, 110.0, 90.0, 150.0),
        ("30", "Центральный федеральный округ", 51.0, 111.0, 91.0, 151.0),
        ("92000000000", "Республика Татарстан (Татарстан)", 45.5, 105.0, "...", 140.0),
        ("92401000000", "Казань", 47.0, "-", 95.0, 141.0),
        ("92499000000", "Город, которого нет в справочнике", 40.0, 100.0, 80.0, 1.0),
        (
            "45000000000",
            "Город Москва столица Российской Федерации город федерального значения",
            70.0,
            130.0,
            110.0,
            200.0,
        ),
        (
            "11100000000",
            "Ненецкий автономный округ (Архангельская область)",
            90.0,
            160.0,
            130.0,
            1.0,
        ),
    ]
    obs, summary = rosstat.parse_sheet(rows, CITIES, 2026, 9)
    by = {(o["product_id"], o["region"], o.get("city_id")): o for o in obs}
    kazan = next(c for c in CITIES if c["name"] == "Казань")
    tatarstan = kazan["region"]
    assert (
        by[("potato", tatarstan, None)]["price_kop"] == 4550
        and by[("potato", tatarstan, None)]["loose"] is True
    )
    assert by[("potato", tatarstan, kazan["id"])]["price_kop"] == 4700
    assert ("eggs", tatarstan, kazan["id"]) not in by  # «-» is no data, not zero
    assert ("milk", tatarstan, None) not in by  # «...» likewise
    assert (
        by[("eggs", tatarstan, None)]["package_size"] == 10
        and by[("eggs", tatarstan, None)]["package_unit"] == "pcs"
    )
    assert ("potato", "Москва", None) in by and (
        "potato",
        "Ненецкий автономный округ",
        None,
    ) in by
    assert all(o["observed_on"] == "2026-09-30" for o in obs)
    assert not any(o["region"] == "Российская Федерация" for o in obs)
    assert summary["unmatched_cities"] == [
        f"{tatarstan}: Город, которого нет в справочнике"
    ]


def test_rosstat_region_aliases_and_urban_okrug_cities() -> None:
    """«Чувашская Республика - Чувашия» is a region (its cities must not fall under the previous
    region), and Moscow-region towns stored as urban okrugs are matched by name."""
    rows = [
        ("Код территории", "Наименование территории", "2501"),
        ("", "", "Картофель, кг"),
        ("94000000000", "Удмуртская Республика", 40.0),
        ("94401000000", "Ижевск", 41.0),
        ("97000000000", "Чувашская Республика - Чувашия", 42.0),
        ("97401000000", "Чебоксары", 43.0),
        ("46000000000", "Московская область", 60.0),
        ("46437000000", "Клин", 61.0),
    ]
    obs, summary = rosstat.parse_sheet(rows, CITIES, 2026, 9)
    by = {(o["region"], o.get("city_id")): o["price_kop"] for o in obs}
    city = {c["name"]: c for c in CITIES}
    assert by[("Чувашская Республика", None)] == 4200
    assert by[("Чувашская Республика", city["Чебоксары"]["id"])] == 4300
    assert by[("Удмуртская Республика", None)] == 4000
    assert by[("Московская область", city["Клин"]["id"])] == 6100
    assert summary["unmatched_cities"] == []


def test_latest_file_prefers_the_current_year_file() -> None:
    html = '<a href="/storage/mediabank/sred_potreb_cen_2025.xlsx"></a><a href="/storage/mediabank/sred_potreb_cen_09-2026.xlsx"></a><a href="/storage/mediabank/sred_potreb_cen_1991-2025.xlsx"></a>'
    assert (
        rosstat.latest_file_url(html)
        == "https://rosstat.gov.ru/storage/mediabank/sred_potreb_cen_09-2026.xlsx"
    )
    assert (
        rosstat.latest_month_sheet(["Содержание", "01(2026)", "09(2026)", "02(2026)"])[
            0
        ]
        == "09(2026)"
    )


def test_every_mapped_product_exists() -> None:
    for products, _, _ in rosstat.GOODS.values():
        assert set(products) <= set(PRODUCTS)
    assert set(magnit.RULES) <= set(PRODUCTS)


def test_publish_groups_by_region_city_and_chain(tmp_path: Path) -> None:
    base = {
        "price_kop": 100,
        "package_size": 1,
        "package_unit": "kg",
        "observed_on": "2026-09-30",
        "loose": True,
    }
    (tmp_path / "rosstat.json").write_text(
        json.dumps(
            {
                "kind": "rosstat",
                "observations": [
                    {**base, "product_id": "potato", "region": "R"},
                    {**base, "product_id": "potato", "region": "R", "city_id": "C1"},
                ],
            }
        ),
        encoding="utf-8",
    )
    (tmp_path / "scraped-magnit.json").write_text(
        json.dumps(
            {
                "kind": "scraped",
                "observations": [
                    {
                        **base,
                        "product_id": "potato",
                        "city_id": "C1",
                        "chain_id": "magnit",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    files = publish.build(tmp_path)
    index = files["index.json"]["files"]
    assert set(index) == {"region:R", "city:C1", "C1:magnit"}
    assert files[index["C1:magnit"]]["entries"][0]["kind"] == "scraped"
    assert files[index["region:R"]]["entries"][0]["date"] == "2026-09-30"


def test_store_location_from_the_page_state() -> None:
    # Fragment of magnit.ru/catalog/ as served on 16.10.2026 (store shown without an address).
    page = 'store:{id:"x",coordinates:{latitude:45.047057,longitude:38.973527},deliveryTypeList:["DELIVERY_TYPE_DELIVERY"],externalId:{owner:"OWNER_MAGNIT",storeCode:"992301"},isActive:true}'
    assert magnit.store_location(page) == ("992301", 45.047057, 38.973527)
    quoted = '{"storeCode": "992302", "coordinates": {"latitude": 55.75, "longitude": 37.61}}'
    assert magnit.store_location(quoted) == ("992302", 55.75, 37.61)
    assert magnit.nearest_city(CITIES, 45.047057, 38.973527)["name"] == "Краснодар"
    assert magnit.store_location("<html>no store</html>") is None


def test_strict_mode_reports_partial_collector_failure(monkeypatch) -> None:
    monkeypatch.setattr(
        run.rosstat,
        "collect",
        lambda cities, ctx: (
            [{"product_id": "potato"}],
            {"regions": 1, "cities": 1, "period": "2026-10"},
        ),
    )
    monkeypatch.setattr(
        run.magnit,
        "collect",
        lambda *a, **kw: (_ for _ in ()).throw(FetchError("broken")),
    )
    assert run.main(["--dry-run", "--only", "rosstat", "--only", "magnit"]) == 0
    assert (
        run.main(["--dry-run", "--only", "rosstat", "--only", "magnit", "--strict"])
        == 1
    )


def test_metro_product_page_offer_and_case_of_packages() -> None:
    from scripts.prices import metro

    page = (
        '<script type="application/ld+json">{"@context":"https://schema.org/","@type":"Product",'
        '"name":"Мука Makfa пшеничная высший сорт, 2кг x 6 шт","brand":{"@type":"Brand","name":"MAKFA"},"offers":{"@type":"Offer",'
        '"priceCurrency":"RUB","price":852,"availability":"https://schema.org/InStock"}}</script>'
    )
    # A case of 6 × 2 kg is 12 kg: a wholesale box, not a shopping-list package.
    assert (
        metro.offer_from_html(page, "https://online.metro-cc.ru/products/muka") is None
    )
    small = page.replace("2кг x 6 шт", "1кг x 2 шт").replace("852", "142")
    offer = metro.offer_from_html(small, "https://online.metro-cc.ru/products/muka")
    assert offer is not None and offer["price"] == 142
    assert magnit.parse_package(offer["name"]) == (2.0, "kg", False)
    assert magnit.match_product(offer["name"]) == "wheat_flour"
    # «~13кг» weight goods are ambiguous (price per kg or per box): skipped.
    assert metro.offer_from_html(small.replace("1кг x 2 шт", "~13кг"), "u") is None
    page = small
    canned = (
        '<script type="application/ld+json">{"@type":"Product","name":"Скумбрия атлантическая Вкусные консервы натуральная, 250г",'
        '"brand":{"@type":"Brand","name":"ВКУСНЫЕ КОНСЕРВЫ"},"offers":{"@type":"Offer","priceCurrency":"RUB","price":159}}</script>'
    )
    # Without the brand the name would read as fresh mackerel; the full name says it is canned.
    assert metro.offer_from_html(canned, "u") is None
    out_of_stock = page.replace("InStock", "OutOfStock")
    assert metro.offer_from_html(out_of_stock, "u") is None


def test_metro_candidates_follow_the_slug_and_skip_the_size_prefix() -> None:
    from scripts.prices import metro

    urls = [
        "https://online.metro-cc.ru/products/450g-makarony-tsar-vitok-gost",
        "https://online.metro-cc.ru/products/moloko-ekonom-ultrapasterizovannoe-35-1l",
        "https://online.metro-cc.ru/products/shampun-dlya-volos",
    ]
    found = metro.candidate_urls(urls, per_product=5)
    assert found["pasta_dry"] == [urls[0]]
    assert found["milk"] == [urls[1]]
    assert not any(urls[2] in v for v in found.values())


def test_metro_stores_from_the_page_state_one_per_city() -> None:
    from scripts.prices import metro

    html = (
        "<script>window.__NUXT__=(function(a,b,c,d){return {tradecenter:{list:["
        '{id:a,store_id:b,name:"Ленинградское ш., 71Г",address:c,city:d},'
        '{id:2,store_id:11,name:"просп. Мира",address:"129226, г. Москва, пр-кт Мира"},'
        '{id:3,store_id:44,name:"Ул. Большевистская",address:"630028, г. Новосибирск, ул. Большевистская, 290"},'
        '{id:4,store_id:90002,name:"Даркцентр Дубровка",address:"Москва"}'
        ']}}}(1,10,"125445, г. Москва, Ленинградское ш.","Москва"));</script>'
    )
    stores = metro.trade_centers(html)
    assert [s["store_id"] for s in stores] == [10, 11, 44, 90002]
    picked = metro.stores_by_city(stores, CITIES, limit=5)
    # Moscow comes first (most populous) with its first store; dark stores are not shops.
    assert [(c["name"], s["store_id"]) for c, s in picked] == [
        ("Москва", 10),
        ("Новосибирск", 44),
    ]
    # Unterminated string literal stops cleanly without raising JSONDecodeError.
    assert metro._js_literals('1,"ok","broken') == [1, "ok"]


def test_metro_collect_counts_products_per_city(monkeypatch) -> None:
    from scripts.prices import metro

    class FakeFetcher:
        requests = 0

        def __init__(self, *a, **kw) -> None:
            pass

        def text(self, url: str) -> str:
            if "sitemap" in url:
                return "<loc>https://online.metro-cc.ru/products/kartofel-1kg</loc><loc>https://online.metro-cc.ru/products/moloko-1l</loc>"
            sid = next((c.value for c in self.cookies if c.name == "metroStoreId"), "10") if hasattr(self, "cookies") else "10"
            return (
                "<script>window.__NUXT__=(function(a){return {tradecenter:{list:["
                '{id:1,store_id:10,name:"М1",address:"г. Москва, ш. 1"},'
                '{id:2,store_id:44,name:"Н1",address:"г. Новосибирск, ул. 2"}'
                ']}}}(a));</script>'
            )

    # Verify Fetcher receives cookies jar and each city gets its own product count.
    pages_by_store = {
        "10": {
            "kartofel": '<script type="application/ld+json">{"@type":"Product","name":"Картофель 1кг","offers":{"@type":"Offer","priceCurrency":"RUB","price":50}}</script>',
            "moloko": '<script type="application/ld+json">{"@type":"Product","name":"Молоко 3,2% 1л","offers":{"@type":"Offer","priceCurrency":"RUB","price":100}}</script>',
        },
        "44": {
            "kartofel": '<script type="application/ld+json">{"@type":"Product","name":"Картофель 1кг","offers":{"@type":"Offer","priceCurrency":"RUB","price":60}}</script>',
            "moloko": "<html>not in stock</html>",
        },
    }

    class StoreAwareFetcher:
        requests = 0

        def __init__(self, base, delay=0, cookies=None) -> None:
            self.cookies = cookies

        def text(self, url: str) -> str:
            if "sitemap" in url:
                return "<loc>https://online.metro-cc.ru/products/kartofel-1kg</loc><loc>https://online.metro-cc.ru/products/moloko-1l</loc>"
            sid = next((c.value for c in self.cookies if c.name == "metroStoreId"), "10")
            body = pages_by_store[sid]["kartofel" if "kartofel" in url else "moloko"]
            return (
                "<script>window.__NUXT__=(function(){return {tradecenter:{list:["
                '{id:1,store_id:10,name:"М1",address:"г. Москва, ш. 1"},'
                '{id:2,store_id:44,name:"Н1",address:"г. Новосибирск, ул. 2"}'
                "]}}}());</script>" + body
            )

    monkeypatch.setattr(metro, "Fetcher", StoreAwareFetcher)
    obs, summary = metro.collect(PRODUCTS, CITIES, per_product=1, max_cities=2)
    assert not summary["uniform_online_price"]
    assert summary["cities"] == [
        {"city": "Москва", "products": 2},
        {"city": "Новосибирск", "products": 1},
    ]
    assert len(obs) == 3


def test_a_collected_chain_drops_its_old_check_only_status() -> None:
    checked = {
        "name": "metro",
        "collected": False,
        "reachable": True,
        "detail": "доступен",
        "reason": "Сайт отвечает, сбор цен ещё не реализован.",
        "checked_at": "2026-10-19T09:00:00+00:00",
    }
    entry = source_entry(checked, True, "2026-10-23T22:00:00+00:00", products=50)
    assert entry["ok"] is True and entry["products"] == 50
    assert entry["updated_at"] == "2026-10-23T22:00:00+00:00"
    assert not {"collected", "reachable", "detail", "reason"} & entry.keys()

    # A failed run keeps the last good data and its date, and reports the error.
    failed = source_entry(entry, False, "2026-10-30T22:00:00+00:00", error="403")
    assert failed["ok"] is False and failed["error"] == "403"
    assert failed["products"] == 50
    assert failed["updated_at"] == "2026-10-23T22:00:00+00:00"


def test_a_dropped_connection_is_a_fetch_error_not_a_crash() -> None:
    import socket
    import threading

    import pytest

    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(1)
    port = server.getsockname()[1]

    def close_without_response() -> None:
        conn, _ = server.accept()
        conn.recv(4096)
        conn.close()

    threading.Thread(target=close_without_response, daemon=True).start()
    fetcher = Fetcher(f"http://127.0.0.1:{port}", delay=0, timeout=5, rules=[])
    with pytest.raises(FetchError, match="RemoteDisconnected"):
        fetcher.get(f"http://127.0.0.1:{port}/file.pem")
    server.close()
