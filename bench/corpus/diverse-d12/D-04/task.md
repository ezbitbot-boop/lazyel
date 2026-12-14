판매 CSV를 지역별로 요약하는 `scripts/summarize.py <in.csv> <out.json>`을 새로 작성하세요 (표준 라이브러리만, `python3 -I scripts/summarize.py data/sales.csv out.json`처럼 실행). 예시 입력은 `data/sales.csv`에 있습니다.
- 입력은 UTF-8이고 첫 줄은 헤더 `date,region,product,qty,unit_price`입니다. 따옴표로 감싼 필드 안에는 쉼표가 들어갈 수 있습니다(예: `"Widget, large"`).
- 빈 줄과 `qty`가 정수로 해석되지 않는 행(예: `abc`, 빈 값)은 건너뛰고, 건너뛴 줄 수를 `skipped`로 셉니다(헤더는 세지 않음).
- 나머지 각 행은 주문 1건이며 매출은 `qty * unit_price`입니다. 지역별로 `revenue`(매출 합계, 소수 둘째 자리로 반올림한 숫자)와 `orders`(행 수)를 구합니다.
- 출력 JSON 형식: `{"regions": [{"region": "...", "revenue": 123.45, "orders": 3}, ...], "skipped": 2}`. `regions`는 `revenue` 내림차순, 같으면 `region` 이름 오름차순으로 정렬합니다.
