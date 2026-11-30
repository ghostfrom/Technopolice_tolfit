"""Створює data/tolfit_data.xlsx - файл, з якого додаток читає всі таблиці.

Запускайте ЛИШЕ для першого створення (або щоб скинути файл до прикладу):
    python make_template.py
Далі редагуйте data/tolfit_data.xlsx вручну в Excel - додаток підхопить зміни
при наступному запуску (або після нової збірки під телефон).

Приклади в файлі - стартові: деякі значення (допуски 18-30 мм, твердість)
довідкові, звірте їх зі своїми таблицями (ГОСТ 25346 / ISO 286-2 / ISO 18265).
"""
import os

import openpyxl
from openpyxl.styles import Font, PatternFill

OUT = os.path.join("data", "tolfit_data.xlsx")
wb = openpyxl.Workbook()


def sheet(ws, headers, rows, widths=None):
    ws.append(headers)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="3F51B5")
    for r in rows:
        ws.append(r)
    for i, h in enumerate(headers):
        ws.column_dimensions[chr(65 + i)].width = (widths or [14] * 9)[i]


ws = wb.active
ws.title = "IT"
sheet(ws, ["size_from", "size_to", "grade", "value_um"], [
    [18, 30, "6", 13], [18, 30, "7", 21], [18, 30, "8", 33],
])

sheet(wb.create_sheet("deviations"),
      ["letter", "size_from", "size_to", "grade_min", "grade_max", "kind", "value_um"], [
    ["f", 18, 30, None, None, "es", -20],
    ["g", 18, 30, None, None, "es", -7],
    ["e", 18, 30, None, None, "es", -40],
    ["d", 18, 30, None, None, "es", -65],
    ["k", 18, 30, "4", "7", "ei", 2],
    ["p", 18, 30, None, None, "ei", 22],
    ["F", 18, 30, None, None, "EI", 20],
    ["G", 18, 30, None, None, "EI", 7],
    ["E", 18, 30, None, None, "EI", 40],
    ["D", 18, 30, None, None, "EI", 65],
], [10, 11, 11, 11, 11, 8, 10])

sheet(wb.create_sheet("materials"),
      ["name", "vc_turn", "vc_mill", "vc_drill", "kc"], [
    ["Сталь 45", 150, 120, 25, 2000],
    ["Сталь 40Х", 130, 100, 22, 2100],
    ["Чавун СЧ20", 110, 90, 30, 1100],
    ["Алюміній Д16", 400, 350, 80, 700],
], [18, 10, 10, 10, 10])

# Твердість сталі: HRC -> HV (за зростанням) та HB в опорних точках (довідково)
HV_BY_HRC = {
    20: 238, 21: 243, 22: 248, 23: 254, 24: 260, 25: 266, 26: 272, 27: 279,
    28: 286, 29: 294, 30: 302, 31: 310, 32: 318, 33: 327, 34: 336, 35: 345,
    36: 354, 37: 363, 38: 372, 39: 382, 40: 392, 41: 402, 42: 412, 43: 423,
    44: 434, 45: 446, 46: 458, 47: 471, 48: 484, 49: 498, 50: 513, 51: 528,
    52: 544, 53: 560, 54: 577, 55: 595, 56: 613, 57: 633, 58: 653, 59: 674,
    60: 697, 61: 720, 62: 746, 63: 772, 64: 800, 65: 832, 66: 865, 67: 900,
    68: 940,
}
HB_BY_HRC = {20: 226, 25: 253, 30: 286, 35: 327, 40: 371, 45: 421, 50: 481}
sheet(wb.create_sheet("hardness"), ["hrc", "hv", "hb"],
      [[h, HV_BY_HRC[h], HB_BY_HRC.get(h)] for h in sorted(HV_BY_HRC)],
      [10, 10, 10])

ws = wb.create_sheet("README")
for line in [
    "Це єдине джерело даних додатка. Редагуйте цей файл і перезапустіть додаток.",
    "Листи: IT, deviations, materials, hardness (назви та заголовки першого рядка не змінювати).",
    "IT: допуск IT у мкм для інтервалу (size_from, size_to] та квалітету. Якщо рядка немає - рахується за формулою.",
    "deviations: літера велика = отвір, мала = вал. kind = es/ei (для отвору EI/ES) - яке відхилення задано у value_um (мкм, зі знаком).",
    "grade_min/grade_max - діапазон квалітетів, на який діє значення (порожньо = усі). Для поправки Delta заводьте окремі рядки по діапазонах квалітетів.",
    "Квалітети 01 і 0 записуйте ТЕКСТОМ ('01'), щоб не сплутати з IT1.",
    "h, H, js, JS обробляються програмою автоматично - у таблицю їх вносити не треба.",
    "materials: vc - швидкість різання, м/хв; kc - питома сила різання, Н/мм2.",
    "hardness: відповідність HRC - HV - HB для сталі; hb можна залишати порожнім. Конвертер інтерполює між рядками, тож чим густіша таблиця, тим точніше.",
]:
    ws.append([line])
ws.column_dimensions["A"].width = 140

os.makedirs("data", exist_ok=True)
wb.save(OUT)
print(OUT, "створено")
