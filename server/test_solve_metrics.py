"""Offline regression tests for the legacy Flask metrics shared by logs and saves."""

import copy
import unittest
from types import SimpleNamespace

from DB_LOGS import (
    calc_pauses,
    convert_to_num,
    process_cube_stats,
    process_solve_stats,
    solve_length,
    total_algs,
)


def parser_rows(*cases):
    # The parser emits an initial state and one row per turn. Each fixture
    # uses four turns per alg, with a single comment at its final turn.
    stats = [{"count": 0, "comment": {}}]
    for phase, targets in cases:
        for _ in range(4):
            stats.append({"count": len(stats), "comment": {}})
        stats[-1]["comment"] = {
            "piece_type_2": {phase: True},
            "comm": list(targets),
            "alg_str": ["R  U R' U'"],
            "alg_time": 0.3,
        }
    return stats


TIMES = [0, 0.1, 0.2, 0.3, 2, 2.1, 2.2, 2.3]


class SolveMetricsTests(unittest.TestCase):
    def test_logging_then_saving_preserves_the_original_helper_targets(self):
        for phase, a, b, special in [
            ("edge", "CAB", "CBQ", "flip"),
            ("corner", "CAB", "CBE", "twist"),
            ("edge", "CBA", "CAM", "flip"),
        ]:
            with self.subTest(phase=phase, targets=a):
                stats = parser_rows((phase, a), (phase, b))
                original = copy.deepcopy(stats)
                log = process_solve_stats(stats, TIMES)
                saved = process_solve_stats(stats, TIMES)
                self.assertEqual(original, stats)
                self.assertEqual(log, saved)
                self.assertEqual(1, total_algs(saved))
                self.assertEqual(8, solve_length(saved))
                event, = saved["comm_events"]
                self.assertEqual([a[0], a[1], special], event["comm"])
                self.assertEqual(2.3, event["exe"])

    def test_gap_starts_at_the_previous_final_turn_and_ends_at_the_first_new_turn(self):
        stats = parser_rows(("edge", "CAB"), ("corner", "CDG"))
        result = process_solve_stats(stats, TIMES)
        self.assertEqual([0, 1.7], [item["recog"] for item in result["comm_events"]])
        self.assertEqual(1.7, calc_pauses(result))

    def test_never_cancels_across_an_intervening_phase(self):
        stats = parser_rows(("edge", "CAB"), ("corner", "CDG"), ("edge", "CBQ"))
        result = process_solve_stats(stats, TIMES + [3, 3.1, 3.2, 3.3])
        targets = ["".join(event["comm"]) for event in result["comm_events"]]
        self.assertEqual(["CAB", "CDG", "CBQ"], targets)
        self.assertEqual(2.4, calc_pauses(result))

    def test_respects_the_recorded_letter_scheme_and_raw_sticker_names(self):
        cube = SimpleNamespace(
            solve_stats=parser_rows(("edge", "CAB"), ("edge", "CBT")),
            moves_time=TIMES, parse_to_lp=True,
            dict_lp={"UF": "C", "UB": "A", "UR": "B", "BU": "T", "RBD": "T"},
        )
        self.assertEqual(["C", "A", "flip"], process_cube_stats(cube)["edge_comms"][0]["comm"])
        cube.parse_to_lp = False
        cube.solve_stats = parser_rows(("edge", ["UF", "UB", "UR"]), ("edge", ["UF", "UR", "BU"]))
        self.assertEqual(["UF", "UB", "flip"], process_cube_stats(cube)["edge_comms"][0]["comm"])

    def test_one_stray_final_turn_does_not_break_saving_a_dnf(self):
        stats = parser_rows(("edge", "CAB"))
        stats.append({"count": 5, "comment": {"mistake": "mistake from here"}})
        self.assertEqual(1, total_algs(process_solve_stats(stats, TIMES[:5])))

    def test_missing_timestamps_do_not_become_zero_pauses(self):
        stats = parser_rows(("edge", "CAB"), ("corner", "CDG"))
        stats[1]["comment"] = {"status": "memo"}
        stats[-1]["comment"].pop("alg_time")
        for times in ([], TIMES[:4], TIMES[:4] + [None], TIMES[:4] + [0.1]):
            result = process_solve_stats(stats, times)
            self.assertIsNone(calc_pauses(result))
            self.assertIsNone(result["corner_comms"][0]["exe"])
            self.assertEqual(2, total_algs(result))
        self.assertIsNone(convert_to_num(""))
        self.assertEqual(61.25, convert_to_num("1:01.25"))

    def test_all_parity_events_are_counted_and_older_metadata_is_supported(self):
        stats = parser_rows(("parity", "CABC"), ("parity", "CDFB"))
        result = process_solve_stats(stats, TIMES)
        self.assertEqual(8, solve_length(result))
        self.assertEqual(2, total_algs(result))
        self.assertTrue(result["has_parity"])
        legacy = {"edge_comms": [], "corner_comms": [], "parity": result["parity"]}
        self.assertEqual(4, solve_length(legacy))
        self.assertEqual(1, total_algs(legacy))
        self.assertEqual(1.7, calc_pauses(legacy))
