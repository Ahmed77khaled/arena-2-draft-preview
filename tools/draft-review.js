const notice = document.getElementById("draft-review-notice");

function placeNotice() {
  const container = document.fullscreenElement ?? document.body;
  if (notice.parentElement !== container) container.append(notice);
}

document.addEventListener("fullscreenchange", placeNotice);
