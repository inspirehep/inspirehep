from collections import OrderedDict

import pytest


def parametrize(test_configurations):
    """Custom parametrize method that accepts a more readable test conf. format.

    It accepts a dictionary whose keys are the test names (ids equivalent) and
    the value of each key is a dictionary of test configuration, in the form of
    { test_parameter1: x, test_parameter2: y}

    Example:
        {
            'Unicode tokens': {'query_str': 'γ-radiation', 'unrecognised_text': ''},
            'Simple token: {'query_str': 'foo', 'unrecognized_text': ''}
        }
    """
    if not test_configurations:
        __tracebackhide__ = True
        pytest.fail("In parametrize test configurations parameter cannot be empty.")

    if not isinstance(test_configurations, dict):
        __tracebackhide__ = True
        pytest.fail(
            "In parametrize test configurations parameter must be a dictionary."
        )

    ordered_tests_config = OrderedDict(sorted(test_configurations.items()))

    for test_name, test_configuration in ordered_tests_config.items():
        ordered_tests_config[test_name] = OrderedDict(
            sorted(test_configuration.items())
        )

    # Extract arg_names from a test configuration
    arg_names = list(next(iter(ordered_tests_config.values())))

    # Generate list of arg_values
    arg_values = [
        ordered_tests_config[test_config].values()
        for test_config in ordered_tests_config
    ]

    # Generate ids list
    ids = list(ordered_tests_config)
    return pytest.mark.parametrize(argnames=arg_names, argvalues=arg_values, ids=ids)
