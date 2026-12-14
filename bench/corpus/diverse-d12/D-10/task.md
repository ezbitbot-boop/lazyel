`inventory/` 패키지의 `store.py`는 재고를 모듈 전역 dict(`_STOCK`)에 담고 모듈 함수(add_item/remove_item/total_value/items)로 다룹니다. 이를 `Store` 클래스로 리팩터링하세요.
- `inventory/store.py`: `Store()` 인스턴스마다 재고가 독립적이어야 합니다. 메서드 `add_item(sku, qty, price)`(기존 SKU면 수량을 더하고 단가는 마지막 값으로 교체), `remove_item(sku, qty)`(없는 SKU는 `KeyError`, 재고보다 많이 빼면 `ValueError`이고 재고는 그대로, 수량이 0이 되면 SKU 삭제), `total_value()`, `items()`(`(sku, qty, price)` 튜플 리스트, sku 오름차순).
- 기존 모듈 수준 함수와 모듈 수준의 가변 재고 상태(dict/list 등)는 남기지 마세요.
- `inventory/report.py`: `render(store)`가 인자로 받은 Store로 지금과 같은 형식의 보고서 문자열을 반환하도록 바꾸세요.
- `inventory/cli.py`: `python3 -m inventory.cli <명령파일>`이 새 Store 하나를 만들어 명령을 실행하고 보고서를 출력하도록 바꾸세요(출력 형식은 지금과 동일, 예: `sample_commands.txt`).
