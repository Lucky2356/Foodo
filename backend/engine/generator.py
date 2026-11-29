"""Menu generator; operation-by-operation twin of frontend/src/engine/generator.ts.

See the TypeScript module for the algorithm description. Any change here must be mirrored there
and the shared fixtures regenerated (npm run fixtures:write) and committed.
"""

from __future__ import annotations

import copy
import math
from typing import Any, TypeGuard

from .basics import Rng, add_days, clamp, is_iso_date, iso_weekday
from .catalog import Catalog, add_to_snapshot, find_method, recipe_ids
from .errors import EngineError
from .nutrition import VITAMIN_IDS, NutritionCache, Table
from .restrictions import (
    REASON_MESSAGES,
    effective_restrictions,
    is_recipe_safe_for,
    kitchen_check,
    recipe_has_disliked_product,
    recipe_has_liked_product,
    recipe_spice,
    recipe_violations,
    spice_tolerance,
)
from .shopping import compute_shopping, empty_shopping_state, unit_price_kop
from .targets import estimate_energy, resolve_vitamin_targets
from .units import to_base

JSON = dict[str, Any]

SCORE = {
    "liked": 1.5,
    "disliked": -2,
    "likedProduct": 0.6,
    "cuisine": 0.8,
    "kidFriendly": 0.6,
    "sameCategorySameDay": -0.5,
    "repeatUse": -1,
    "sharedIngredient": 0.3,
    "sharedIngredientCap": 2,
    "newProduct": 0.3,
    "newProductCap": 2,
    "primaryWeekUse": 0.6,
    "timePer120Min": 1,
    "vitamins": 1,
    "energyFit": 4,
    "energyGuide": 4,
    "samePrimaryRecent": -0.7,
    "dietBonusCap": 1.5,
    "previousMenu": -1,
    "jitter": 0.5,
    "unfilledPenalty": 100,
    "budgetExceededPenalty": 1000,
    "maxEvaluations": 250000,
}

DEFAULT_SETTINGS: JSON = {
    "skill": "any",
    "diet_mode": "regular",
    "equipment": ["stove", "oven", "microwave"],
    "max_total_min": None,
    "max_total_min_weekend": None,
    "cuisines": [],
    "repeat": {"mode": "unique", "max_uses": 2, "min_gap_days": 2, "cook_days": [], "batch_days": 2, "batch_slots": ["lunch", "dinner"]},
    "container_days": [],
    "vitamins": {"enabled": False, "target_set": None, "demo": False},
    "budget": {"limit_kop": None, "currency": "RUB"},
    "tolerances": {"energy_pct": 10, "macro_pct": 20},
    "portion_min": 0.5,
    "portion_max": 2,
}


def _is_int(value: Any) -> TypeGuard[int | float]:
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return True
    return isinstance(value, float) and value.is_integer()


def validate_plan_request(req: JSON, catalog: Catalog) -> None:
    if not is_iso_date(req.get("start_date")):
        raise EngineError("invalid_date", "Некорректная дата начала меню.")
    days = req.get("days")
    if not _is_int(days) or days < 1 or days > 35:
        raise EngineError("invalid_days", "Период меню должен быть от 1 до 35 дней.")
    seed = req.get("seed")
    if not _is_int(seed) or seed < 0 or seed > 4294967295:
        raise EngineError("invalid_seed", "Seed должен быть целым числом от 0 до 4294967295.")
    if len(req["slots"]) == 0:
        raise EngineError("no_slots", "Выберите хотя бы один приём пищи.")
    known = {s["id"] for s in catalog.reference["meal_slots"]}
    for s in req["slots"]:
        if s not in known:
            raise EngineError("unknown_slot", f"Неизвестный приём пищи: {s}.")
    if len(set(req["slots"])) != len(req["slots"]):
        raise EngineError("duplicate_slot", "Приёмы пищи повторяются.")
    if len(req["members"]) == 0:
        raise EngineError("no_members", "Добавьте хотя бы одного участника.")
    if len(req["members"]) > 20:
        raise EngineError("too_many_members", "В одной семье может быть не больше 20 участников.")
    avoid = req.get("avoid_recipes")
    if avoid is not None and (not isinstance(avoid, list) or len(avoid) > 2000 or not all(isinstance(x, str) for x in avoid)):
        raise EngineError("invalid_avoid", "Список блюд прошлого меню должен быть списком идентификаторов.")
    s = req["settings"]
    if not (s["portion_min"] > 0 and s["portion_max"] >= s["portion_min"] and s["portion_max"] <= 5):
        raise EngineError("invalid_portion_range", "Некорректный диапазон порций.")
    r = s["repeat"]
    if r["mode"] != "unique" and (r["max_uses"] < 1 or r["min_gap_days"] < 0):
        raise EngineError("invalid_repeat", "Некорректные параметры повторов.")
    if r["mode"] == "batch" and (r["batch_days"] < 1 or r["batch_days"] > 7):
        raise EngineError("invalid_batch_days", "Партия может использоваться от 1 до 7 дней.")
    limit = s["budget"]["limit_kop"]
    if limit is not None and (not _is_int(limit) or limit < 0):
        raise EngineError("invalid_budget", "Бюджет должен быть неотрицательной суммой.")
    if not any(m["id"] == s["diet_mode"] for m in catalog.reference["diet_modes"]):
        raise EngineError("unknown_diet_mode", "Неизвестный режим питания.")
    for limit_value in (s["max_total_min"], s.get("max_total_min_weekend")):
        if limit_value is not None and (not _is_int(limit_value) or limit_value < 5 or limit_value > 1440):
            raise EngineError("invalid_time_limit", "Лимит времени готовки должен быть от 5 до 1440 минут.")
    cuisines = {c["id"] for c in catalog.reference.get("cuisines") or []}
    for c in s.get("cuisines") or []:
        if c not in cuisines:
            raise EngineError("unknown_cuisine", f"Неизвестная кухня: {c}.")
    diet_types = {t["id"] for t in catalog.reference.get("diet_types") or []}
    for m in req["members"]:
        for t in m.get("diet_types") or []:
            if t not in diet_types:
                raise EngineError("unknown_diet_type", f"Неизвестный тип питания у участника «{m['name']}»: {t}.")
        tol = m.get("spice_tolerance")
        if tol is not None and (not _is_int(tol) or tol < 0 or tol > 2):
            raise EngineError("invalid_spice_tolerance", f"Допустимая острота у участника «{m['name']}» должна быть 0, 1 или 2.")
    vit = s["vitamins"]
    if vit["enabled"] and vit["target_set"]:
        target_set = catalog.target_sets.get(vit["target_set"])
        if target_set is None:
            raise EngineError("unknown_target_set", "Выбранный набор целевых значений не найден.")
        if target_set["demo"] and not vit["demo"]:
            raise EngineError("demo_targets_not_allowed", "Демонстрационные нормы можно использовать только в демонстрационном сценарии.")


GUIDE_ADULT_KCAL = 2000
PRIMARY_GROUPS = {"meat", "fish_seafood", "legumes", "rice", "pasta", "buckwheat", "cereals", "potatoes"}


def energy_guide(m: JSON) -> float | None:
    """Twin of energyGuide in generator.ts: ranking guide for an adult on simple portions."""
    age = m.get("age")
    if age is not None and age < 18:
        return None
    estimate = estimate_energy({**m, "goal": None})
    if estimate["available"] and estimate["kcal"] is not None:
        return float(estimate["kcal"])
    return GUIDE_ADULT_KCAL * m["portion_factor"]


# Starchy bases compared as a group: spaghetti after macaroni is still «pasta again».
STARCH_GROUPS = {"rice", "pasta", "buckwheat", "cereals", "potatoes"}


def main_products(catalog: Catalog, recipe: JSON) -> list[str]:
    """Twin of mainProducts in generator.ts: the protein (heaviest meat, fish or legume ingredient,
    by product) and the starchy base (heaviest grain, pasta or potato ingredient, by group)."""
    groups = {c["id"]: c.get("parent") or c["id"] for c in catalog.reference["categories"]}
    # [product id, key, edible mass] of the heaviest protein and starchy base so far.
    best: dict[str, list[Any]] = {"protein": ["", "", 0.0], "base": ["", "", 0.0]}
    for ing in recipe["ingredients"]:
        product = catalog.products.get(ing["product"])
        if product is None:
            continue
        group = product["category"] if product["category"] in PRIMARY_GROUPS else groups.get(product["category"], "")
        if group not in PRIMARY_GROUPS:
            continue
        base = to_base(product, ing["qty"], ing["unit"])
        if base is None:
            continue
        if product["base_unit"] == "g":
            mass = base
        elif product["base_unit"] == "pcs":
            mass = base * (product.get("piece_g") or 0)
        else:
            mass = base * (product.get("density_g_ml") or 0)
        slot = best["base"] if group in STARCH_GROUPS else best["protein"]
        if mass > slot[2] or (mass == slot[2] and mass > 0 and product["id"] < slot[0]):
            slot[:] = [product["id"], f"group:{group}" if group in STARCH_GROUPS else product["id"], mass]
    return [str(k) for k in (best["protein"][1], best["base"][1]) if k != ""]


def _note_primary(state: _State, day: int, keys: list[str]) -> None:
    if keys:
        state.primary_by_day.setdefault(day, set()).update(keys)


class _State:
    def __init__(self, members: list[JSON]) -> None:
        self.uses: dict[str, int] = {}
        self.last_day: dict[str, int] = {}
        self.products: set[str] = set()
        self.vit_have: dict[str, dict[str, float]] = {m["id"]: {} for m in members}
        self.categories_by_day: dict[int, set[str]] = {}
        self.primary_by_day: dict[int, set[str]] = {}
        self.batches: list[JSON] = []
        self.meals: list[JSON] = []
        self.unfilled: list[JSON] = []
        self.conflicts: list[JSON] = []
        self.warnings: list[str] = []
        self.active_batch: dict[str, JSON] = {}
        self.score: float = 0
        self.batch_seq = 0
        self.item_seq = 0


class _Planner:
    def __init__(self, req: JSON, catalog: Catalog) -> None:
        self.req = req
        self.catalog = catalog
        self.recipes = recipe_ids(catalog)
        self.previous: set[str] = set(req.get("avoid_recipes") or [])
        self.nutrition = NutritionCache(catalog)
        self.dates = [add_days(req["start_date"], d) for d in range(req["days"])]
        share_sum: float = 0
        for s in req["slots"]:
            share_sum += self.slot_ref(s)["energy_share"]
        self.slot_share = {s: self.slot_ref(s)["energy_share"] / share_sum for s in req["slots"]}
        self.kitchen_cache: dict[str, JSON] = {}
        self.safe_cache: dict[str, bool] = {}
        self.unit_prices: dict[str, float | None] = {}
        self.recipe_products: dict[str, list[str]] = {}
        for rid in self.recipes:
            products: list[str] = []
            for ing in catalog.recipes[rid]["ingredients"]:
                p = catalog.products.get(ing["product"])
                if p is not None and p.get("purchasable") is not False and p["id"] not in products:
                    products.append(p["id"])
            self.recipe_products[rid] = products
        self.main_products: dict[str, list[str]] = {rid: main_products(catalog, catalog.recipes[rid]) for rid in self.recipes}
        self.kcal_targets: dict[str, float | None] = {}
        self.kcal_guides: dict[str, float | None] = {}
        self.vit_targets: dict[str, dict[str, float]] = {}
        vit = req["settings"]["vitamins"]
        for m in req["members"]:
            self.kcal_targets[m["id"]] = m["kcal_target"] if m["portion_mode"] == "target" and m.get("kcal_target") else None
            self.kcal_guides[m["id"]] = None if m["portion_mode"] == "target" else energy_guide(m)
            targets: dict[str, float] = {}
            if vit["enabled"]:
                for t in resolve_vitamin_targets(catalog, m, vit["target_set"], vit["demo"]):
                    if t["status"] == "ok" and t["daily"] is not None and t["daily"] > 0:
                        targets[t["nutrient"]] = t["daily"] * req["days"]
            self.vit_targets[m["id"]] = targets
        self.evaluated = 0

    def slot_ref(self, slot: str) -> JSON:
        for s in self.catalog.reference["meal_slots"]:
            if s["id"] == slot:
                return s
        raise EngineError("unknown_slot", f"Неизвестный приём пищи: {slot}.")

    def participants(self, slot: str) -> list[JSON]:
        slot_members = self.req.get("slot_members") or {}
        ids = slot_members.get(slot)
        return [m for m in self.req["members"] if ids is None or m["id"] in ids]

    def is_weekend(self, day: int) -> bool:
        """Saturday and Sunday may have their own cooking time limit."""
        return iso_weekday(self.dates[day]) >= 6

    def time_limit(self, weekend: bool) -> int | None:
        s = self.req["settings"]
        # A missing weekend limit (older settings) means «same as weekdays»; None means «no limit».
        if weekend and "max_total_min_weekend" in s:
            return s["max_total_min_weekend"]
        return s["max_total_min"]

    def kitchen(self, recipe_id: str, slot: str, container: bool, weekend: bool = False) -> JSON:
        key = f"{recipe_id}|{slot}|{1 if container else 0}|{1 if weekend else 0}"
        check = self.kitchen_cache.get(key)
        if check is None:
            s = self.req["settings"]
            check = kitchen_check(
                self.catalog,
                self.catalog.recipes[recipe_id],
                slot,
                s["equipment"],
                s["skill"],
                self.time_limit(weekend),
                container,
                self.main_course(recipe_id, slot),
            )
            self.kitchen_cache[key] = check
        return check

    def main_course(self, recipe_id: str, slot: str) -> bool:
        """Lunch and dinner are built around a main course: a soup or a main dish, or another dish that is
        hearty enough on its own (a Caesar salad with chicken, not a radish salad). A partial nutrient
        total is a lower bound, so reaching the threshold with it still proves the dish is hearty."""
        rule = self.slot_ref(slot).get("main_course")
        if rule is None:
            return True
        if self.catalog.recipes[recipe_id]["category"] in rule["categories"]:
            return True
        serving = self.per_serving(recipe_id)
        return bool(serving["kcal"]["value"] >= rule["hearty_kcal"] and serving["protein"]["value"] >= rule["hearty_protein"])

    def safe(self, recipe_id: str, member: JSON) -> bool:
        key = f"{recipe_id}|{member['id']}"
        ok = self.safe_cache.get(key)
        if ok is None:
            ok = is_recipe_safe_for(self.catalog, self.catalog.recipes[recipe_id], member)
            self.safe_cache[key] = ok
        return ok

    def unit_price(self, product_id: str) -> float | None:
        if product_id not in self.unit_prices:
            product = self.catalog.products.get(product_id)
            self.unit_prices[product_id] = unit_price_kop(self.req.get("prices"), product) if product is not None else None
        return self.unit_prices[product_id]

    def per_serving(self, recipe_id: str) -> Table:
        return self.nutrition.per_serving(recipe_id)

    def portion(self, member: JSON, recipe_id: str, slot: str) -> float:
        s = self.req["settings"]
        kcal_target = self.kcal_targets.get(member["id"])
        if kcal_target is not None:
            meal_kcal = kcal_target * self.slot_share.get(slot, 0)
            serving = self.per_serving(recipe_id)["kcal"]["value"]
            if serving > 0:
                return clamp(math.floor(meal_kcal / serving * 20 + 0.5) / 20, s["portion_min"], s["portion_max"])
            return clamp(1, s["portion_min"], s["portion_max"])
        return clamp(member["portion_factor"], 0.25, 3)

    def energy_penalty(self, recipe_id: str, slot: str, portions: dict[str, float], people: list[JSON]) -> float:
        """Twin of energyPenalty in generator.ts: weighted miss of the meal energy (target or guide)."""
        serving = self.per_serving(recipe_id)["kcal"]["value"]
        if not serving > 0:
            return 0
        total: float = 0
        n = 0
        for m in people:
            target = self.kcal_targets.get(m["id"])
            guide = self.kcal_guides.get(m["id"])
            daily = target if target is not None else guide
            if daily is None:
                continue
            meal_kcal = daily * self.slot_share.get(slot, 0)
            if not meal_kcal > 0:
                continue
            miss = min(1, abs(portions.get(m["id"], 0) * serving - meal_kcal) / meal_kcal)
            total += (SCORE["energyFit"] if target is not None else SCORE["energyGuide"]) * miss
            n += 1
        return 0 if n == 0 else total / n

    def repeat_allowed(self, state: _State, recipe_id: str, day: int) -> bool:
        r = self.req["settings"]["repeat"]
        uses = state.uses.get(recipe_id, 0)
        if r["mode"] == "unique":
            return uses === 0 if False else uses == 0
        if uses >= r["max_uses"]:
            return False
        last = state.last_day.get(recipe_id)
        return last is None or day - last >= r["min_gap_days"]

    def estimate_cost(self, recipe_id: str, total_portions: float) -> float:
        recipe = self.catalog.recipes[recipe_id]
        scale = total_portions / recipe["servings"]
        cost: float = 0
        for ing in recipe["ingredients"]:
            product = self.catalog.products.get(ing["product"])
            if product is None or product.get("purchasable") is False:
                continue
            price = self.unit_price(product["id"])
            if price is None:
                continue
            base = to_base(product, ing["qty"] * scale, ing["unit"])
            if base is None:
                continue
            cost += base * price
        return cost

    def vitamin_gain(self, state: _State, recipe_id: str, portions: dict[str, float], people: list[JSON]) -> float:
        meals = self.req["days"] * len(self.req["slots"])
        gain: float = 0
        serving = self.per_serving(recipe_id)
        for m in people:
            targets = self.vit_targets[m["id"]]
            have = state.vit_have[m["id"]]
            factor = portions.get(m["id"], 0)
            for vit in VITAMIN_IDS:
                period = targets.get(vit)
                if period is None:
                    continue
                amount = serving[vit]
                if not amount["complete"]:
                    continue
                current = have.get(vit, 0)
                add = amount["value"] * factor
                shares = (min(period, current + add) - min(period, current)) / period * meals
                gain += min(1, shares)
        return gain

    def score(
        self, state: _State, recipe_id: str, people: list[JSON], day: number_or_int := 0, slot: str = "", container: bool = False, cost_weight: float = 0, budget_per_meal: float = 0
    ) -> float:
        return 0.0
