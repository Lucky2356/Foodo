from __future__ import annotations

import copy
from datetime import date
from typing import Any

import pytest
from rest_framework.test import APIClient

from engine.catalog import Catalog, load_seed_catalog
from engine.generator import DEFAULT_SETTINGS, generate_menu
from tests.conftest import add_member, household_id

pytestmark = pytest.mark.django_db


def _mini_catalog() -> Catalog:
    base = load_seed_catalog()
    p_prot = {
        "id": "p_prot",
        "name": "Белковый продукт",
        "category": "meat",
        "department": "Мясо",
        "state": "raw",
        "base_unit": "g",
        "edible_fraction": 1.0,
        "allergens": [],
        "contains": [],
        "composition_known": True,
        "source": "test",
        "nutrients": {"kcal": 200, "protein": 40, "fat": 2, "carbs": 5, "fiber": 0},
    }
    p_carb = {
        "id": "p_carb",
        "name": "Углеводный продукт",
        "category": "vegetables",
        "department": "Овощи",
        "state": "raw",
        "base_unit": "g",
        "edible_fraction": 1.0,
        "allergens": [],
        "contains": [],
        "composition_known": True,
        "source": "test",
        "nutrients": {"kcal": 200, "protein": 7, "fat": 2, "carbs": 38, "fiber": 0},
    }
    r_prot = {
        "id": "high_protein",
        "version": 1,
        "name": "Белковое блюдо",
        "category": "main",
        "meal_types": ["lunch"],
        "servings": 1,
        "yield_g": 300,
        "ingredients": [{"product": "p_prot", "qty": 300, "unit": "g"}],
        "methods": [{"id": "stove", "name": "На плите", "equipment": ["stove"], "active_min": 10, "total_min": 20, "steps": ["1"]}],
        "techniques": ["boil"],
        "diet_tags": [],
        "container_ok": True,
        "source": "test",
    }
    r_carb = {
        "id": "high_carb",
        "version": 1,
        "name": "Углеводное блюдо",
        "category": "main",
        "meal_types": ["lunch"],
        "servings": 1,
        "yield_g": 300,
        "ingredients": [{"product": "p_carb", "qty": 300, "unit": "g"}],
        "methods": [{"id": "stove", "name": "На плите", "equipment": ["stove"], "active_min": 10, "total_min": 20, "steps": ["1"]}],
        "techniques": ["boil"],
        "diet_tags": [],
        "container_ok": True,
        "source": "test",
    }
    return Catalog(
        products={"p_prot": p_prot, "p_carb": p_carb},
        recipes={"high_protein": r_prot, "high_carb": r_carb},
        reference=base.reference,
        target_sets=base.target_sets,
    )


def _recipe_of(menu: dict[str, Any], slot: str = "lunch") -> str:
    meal = next(m for m in menu["meals"] if m["slot"] == slot)
    item = meal["items"][0]
    batch = next(b for b in menu["batches"] if b["id"] == item["batch_id"])
    return str(batch["recipe_id"])


def test_v029_member_macro_targets_validation(alice: tuple[APIClient, dict[str, Any]]) -> None:
    ac, au = alice
    hid = household_id(au)
    created = ac.post(
        f"/api/households/{hid}/members/",
        {
            "name": "Лена",
            "age": 30,
            "portion_mode": "target",
            "portion_factor": 1,
            "kcal_target": 1900,
            "macro_targets": {"protein": 130, "fat": 65, "carbs": 200},
        },
        format="json",
    )
    assert created.status_code == 201
    mid = created.json()["id"]
    assert created.json()["macro_targets"] == {"protein": 130.0, "fat": 65.0, "carbs": 200.0}

    partial = ac.patch(
        f"/api/households/{hid}/members/{mid}/",
        {"macro_targets": {"protein": 120, "fat": None, "carbs": None}},
        format="json",
    )
    assert partial.status_code == 200
    assert partial.json()["macro_targets"] == {"protein": 120.0, "fat": None, "carbs": None}

    cleared = ac.patch(
        f"/api/households/{hid}/members/{mid}/",
        {"macro_targets": {"protein": None, "fat": None, "carbs": None}},
        format="json",
    )
    assert cleared.status_code == 200
    assert cleared.json()["macro_targets"] is None

    for bad in ({"protein": 0}, {"fat": 1001}, "not-a-dict"):
        r = ac.patch(f"/api/households/{hid}/members/{mid}/", {"macro_targets": bad}, format="json")
        assert r.status_code == 400


def test_v029_price_batch_import_with_available(alice: tuple[APIClient, dict[str, Any]]) -> None:
    ac, au = alice
    hid = household_id(au)
    today = date.today().isoformat()
    r = ac.post(
        f"/api/households/{hid}/prices/",
        {
            "entries": [
                {"product_id": "potato", "price_kop": 5500, "package_size": 1, "package_unit": "kg", "date": today, "source": "CSV", "available": False},
                {"product_id": "carrot", "price_kop": 4200, "package_size": 1, "package_unit": "kg", "date": today, "source": "CSV", "available": True},
            ]
        },
        format="json",
    )
    assert r.status_code == 201
    assert len(r.json()["created"]) == 2
    own = ac.get(f"/api/households/{hid}/prices/").json()["own"]
    by_pid = {item["product_id"]: item for item in own}
    assert by_pid["potato"]["available"] is False
    assert by_pid["carrot"]["available"] is True

    bad = ac.post(
        f"/api/households/{hid}/prices/",
        {
            "entries": [
                {"product_id": "onion", "price_kop": 3000, "package_size": 1, "package_unit": "kg", "date": today},
                {"product_id": "unknown_prod", "price_kop": 3000, "package_size": 1, "package_unit": "kg", "date": today},
            ]
        },
        format="json",
    )
    assert bad.status_code == 400
    assert len(ac.get(f"/api/households/{hid}/prices/").json()["own"]) == 2


def test_v029_viewer_role_readonly_enforcement(
    alice: tuple[APIClient, dict[str, Any]],
    bob: tuple[APIClient, dict[str, Any]],
) -> None:
    ac, au = alice
    bc, _bu = bob
    hid = household_id(au)
    add_member(ac, hid, name="Аня")
    menu_res = ac.post(f"/api/households/{hid}/menus/", {"start_date": "2026-10-19", "days": 1, "seed": 42}, format="json")
    assert menu_res.status_code == 201
    menu_id = menu_res.json()["id"]

    inv = ac.post(f"/api/households/{hid}/invitations/", {"email": "bob@example.com", "role": "viewer"}, format="json")
    assert inv.status_code == 201
    assert bc.post("/api/invitations/accept/", {"token": inv.json()["token"]}, format="json").status_code == 200

    assert bc.get(f"/api/households/{hid}/").status_code == 200
    assert bc.get(f"/api/households/{hid}/menus/").status_code == 200
    assert bc.get(f"/api/households/{hid}/prices/").status_code == 200
    assert bc.get(f"/api/households/{hid}/pantry/").status_code == 200
    assert bc.get(f"/api/households/{hid}/recipes/").status_code == 200

    assert bc.patch(f"/api/households/{hid}/", {"name": "Чужое имя"}, format="json").status_code == 403
    assert bc.post(f"/api/households/{hid}/members/", {"name": "Кто-то", "portion_mode": "simple", "portion_factor": 1}, format="json").status_code == 403
    assert bc.post(f"/api/households/{hid}/menus/", {"start_date": "2026-10-20", "days": 1}, format="json").status_code == 403
    assert bc.post(f"/api/households/{hid}/menus/{menu_id}/ops/", {"op": "remove", "item_id": "missing"}, format="json").status_code == 403
    assert bc.patch(f"/api/households/{hid}/menus/{menu_id}/shopping/", {"marks": {}}, format="json").status_code == 403
    assert bc.post(f"/api/households/{hid}/pantry/", {"product_id": "potato", "qty": 100, "unit": "g"}, format="json").status_code == 403
    assert (
        bc.post(
            f"/api/households/{hid}/prices/", {"product_id": "potato", "price_kop": 1000, "package_size": 1, "package_unit": "kg"}, format="json"
        ).status_code
        == 403
    )
    assert bc.post(f"/api/households/{hid}/recipes/", {"name": "Тест"}, format="json").status_code == 403
    assert bc.post(f"/api/households/{hid}/water/", {"member_id": "x", "amount_ml": 250}, format="json").status_code == 403
    assert bc.post(f"/api/households/{hid}/habits/", {"member_id": "x", "name": "Сон"}, format="json").status_code == 403
    assert bc.post(f"/api/households/{hid}/favorites/", {"recipe_id": "borshch-s-govyadinoy"}, format="json").status_code == 403


def test_v029_macro_targets_and_slot_members_engine_parity(alice: tuple[APIClient, dict[str, Any]]) -> None:
    cat = _mini_catalog()
    base_settings = copy.deepcopy(DEFAULT_SETTINGS)
    base_settings["tolerances"] = {"energy_pct": 10, "macro_pct": 5}

    base_member = {
        "id": "m1",
        "name": "Аня",
        "age": 30,
        "sex": "female",
        "height_cm": 168,
        "weight_kg": 62,
        "activity": "moderate",
        "goal": "maintain",
        "portion_mode": "target",
        "portion_factor": 1,
        "kcal_target": 600,
        "restrictions": {"products": [], "categories": [], "allergens": []},
        "preferences": {"liked_recipes": [], "disliked_products": []},
    }
    prot_req = {
        "start_date": "2026-10-19",
        "days": 1,
        "seed": 42,
        "slots": ["lunch"],
        "members": [{**base_member, "macro_targets": {"protein": 120, "fat": 6, "carbs": 15}}],
        "settings": base_settings,
        "pins": [],
        "pantry": [],
        "prices": None,
    }
    carb_req = {
        **prot_req,
        "members": [{**base_member, "macro_targets": {"protein": 21, "fat": 6, "carbs": 114}}],
    }
    assert _recipe_of(generate_menu(prot_req, cat)["menu"]) == "high_protein"
    assert _recipe_of(generate_menu(carb_req, cat)["menu"]) == "high_carb"

    simple_base = generate_menu({**prot_req, "members": [{**base_member, "portion_mode": "simple", "macro_targets": None}]}, cat)["menu"]
    simple_macros = generate_menu(
        {**prot_req, "members": [{**base_member, "portion_mode": "simple", "macro_targets": {"protein": 150, "fat": 10, "carbs": 10}}]}, cat
    )["menu"]
    assert _recipe_of(simple_macros) == _recipe_of(simple_base)

    ac, au = alice
    hid = household_id(au)
    m1 = add_member(ac, hid, name="Аня", portion_mode="target", kcal_target=1800, macro_targets={"protein": 120, "fat": 60, "carbs": 180})
    m2 = add_member(ac, hid, name="Боря", portion_mode="simple")
    patched = ac.patch(
        f"/api/households/{hid}/",
        {
            "settings": {
                "slots": ["breakfast", "dinner"],
                "days": 1,
                "slot_members": {"breakfast": [m1["id"]], "dinner": [m1["id"], m2["id"]]},
                "plan": {"tolerances": {"energy_pct": 10, "macro_pct": 5}},
            }
        },
        format="json",
    )
    assert patched.status_code == 200
    generated = ac.post(f"/api/households/{hid}/menus/", {"start_date": "2026-10-19", "days": 1, "seed": 42}, format="json")
    assert generated.status_code == 201
    meals = generated.json()["menu"]["meals"]
    breakfast_item = next(m for m in meals if m["slot"] == "breakfast")["items"][0]
    dinner_item = next(m for m in meals if m["slot"] == "dinner")["items"][0]
    assert list(breakfast_item["portions"].keys()) == [m1["id"]]
    assert sorted(dinner_item["portions"].keys()) == sorted([m1["id"], m2["id"]])
