from __future__ import annotations

from typing import Any

import pytest
from rest_framework.request import Request
from rest_framework.test import APIClient, APIRequestFactory

from catalog.models import Category, Product, Recipe, RecipeMethod
from catalog.services import bump_catalog_version
from geo.models import City
from households.models import Household, Invitation
from households.views import GuestImportView, MenuListView
from tests.conftest import TEST_PASSWORD, add_member, household_id

pytestmark = pytest.mark.django_db


def test_p2_settings_max_total_min_1440_and_throttles(alice: tuple[APIClient, dict[str, Any]]) -> None:
    client, user = alice
    hid = household_id(user)
    r = client.patch(f"/api/households/{hid}/", {"settings": {"slots": ["lunch"], "days": 7, "plan": {"max_total_min": 720}}}, format="json")
    assert r.status_code == 200
    assert r.json()["settings"]["plan"]["max_total_min"] == 720
    factory = APIRequestFactory()
    menu_post = MenuListView()
    menu_post.request = Request(factory.post("/"))
    menu_get = MenuListView()
    menu_get.request = Request(factory.get("/"))
    assert len(menu_post.get_throttles()) >= 3
    assert len(menu_get.get_throttles()) == 2
    assert len(GuestImportView().get_throttles()) >= 3


def test_p2_habit_patch_export_and_invitation_lifecycle(alice: tuple[APIClient, dict[str, Any]], bob: tuple[APIClient, dict[str, Any]]) -> None:
    ac, au = alice
    bc, _bu = bob
    hid = household_id(au)
    member = add_member(ac, hid, timezone="Pacific/Honolulu")
    created = ac.post(f"/api/households/{hid}/habits/", {"member_id": member["id"], "name": "Вода"}, format="json").json()
    patched = ac.patch(f"/api/households/{hid}/habits/{created['id']}/", {"name": "Зарядка", "archived": True}, format="json")
    assert patched.status_code == 200
    assert patched.json()["name"] == "Зарядка"
    assert patched.json()["archived"] is True

    exp = ac.get("/api/account/export/").json()
    eh = next(h for h in exp["households"] if h["id"] == hid)
    assert "share_prices" in eh
    assert eh["habits"][0]["archived"] is True

    # Open invitation can be cancelled by owner and accepted invitations never resurrect after account deletion.
    inv_res = ac.post(f"/api/households/{hid}/invitations/", {"email": "bob@example.com", "role": "viewer"}, format="json")
    assert inv_res.status_code == 201
    token = inv_res.json()["token"]
    inv_list = ac.get(f"/api/households/{hid}/invitations/").json()["invitations"]
    cancel_res = ac.delete(f"/api/households/{hid}/invitations/", {"invitation_id": inv_list[0]["id"]}, format="json")
    assert cancel_res.status_code == 204
    assert bc.post("/api/invitations/accept/", {"token": token}, format="json").status_code == 400

    token2 = ac.post(f"/api/households/{hid}/invitations/", {"email": "bob@example.com", "role": "viewer"}, format="json").json()["token"]
    assert bc.post("/api/invitations/accept/", {"token": token2}, format="json").status_code == 200
    assert bc.post("/api/account/delete/", {"password": TEST_PASSWORD, "confirm": "УДАЛИТЬ"}, format="json").status_code == 200
    assert Invitation.objects.filter(household_id=hid).count() == 0


def test_p2_price_share_throttle_not_spent_when_disabled(alice: tuple[APIClient, dict[str, Any]], monkeypatch: Any) -> None:
    ac, au = alice
    hid = household_id(au)
    city = City.objects.first()
    assert city is not None
    Household.objects.filter(pk=hid).update(city=city, share_prices=False)
    calls = 0

    def _deny(*_args: Any, **_kwargs: Any) -> bool:
        nonlocal calls
        calls += 1
        return False

    monkeypatch.setattr("households.views.PriceShareThrottle.allow_request", _deny)
    r = ac.post(
        f"/api/households/{hid}/prices/",
        {"product_id": "potato", "price_kop": 5000, "package_size": 1, "package_unit": "kg", "observed_on": "2026-10-12"},
        format="json",
    )
    assert r.status_code == 201
    assert calls == 0


def test_p3_recipe_list_hides_unknown_composition_for_product_exclusions(alice: tuple[APIClient, dict[str, Any]]) -> None:
    ac, _ = alice
    cat = Category.objects.first()
    assert cat is not None
    prod = Product.objects.create(
        id="mystery_item",
        name="Секретная смесь",
        category=cat,
        department="Другое",
        state="processed",
        base_unit="g",
        edible_fraction=1.0,
        composition_known=False,
        source="test",
    )
    rec = Recipe.objects.create(
        id="mystery_dish", name="Салат с секретом", category="salad", meal_types=["lunch"], servings=1, source="catalog", visibility="public"
    )
    rec.ingredients.create(product=prod, qty=50, unit="g", position=0)
    RecipeMethod.objects.create(recipe=rec, method_id="raw", name="Без варки", active_min=5, total_min=5, steps=["1"])
    bump_catalog_version()
    unfiltered = ac.get("/api/catalog/recipes/?search=секретом")
    assert unfiltered.status_code == 200
    assert any(item["id"] == "mystery_dish" for item in unfiltered.json()["results"])
    r = ac.get("/api/catalog/recipes/?search=секретом&exclude_products=potato")
    assert r.status_code == 200
    assert all(item["id"] != "mystery_dish" for item in r.json()["results"])
