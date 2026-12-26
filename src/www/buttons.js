"use strict";

function showButtons(values) {
  values.forEach((value, index) => {
    const button = document.getElementById("button-" + index);
    button.querySelector("strong").textContent = value ?? "—";
    button.classList.toggle("pressed", Boolean(value));
  });
}

bindChannel("buttons", {
  reset: () => showButtons(Array(8).fill(null)),
  example: () => showButtons([1, 0, 0, 1, 0, 1, 0, 0]),
  render(data) {
    if (!validSeries(data?.directions, 4) || !validSeries(data?.right_buttons, 4)) return false;
    showButtons([...data.directions.slice(0, 4), ...data.right_buttons.slice(0, 4)]);
    return true;
  },
});
