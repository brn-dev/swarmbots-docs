"use strict";

document.documentElement.classList.remove("no-js");
const menu = document.getElementById("menu");
const sidebar = document.getElementById("sidebar");
const small = matchMedia("(max-width:900px)");
function showMenu(open) {
  sidebar.classList.toggle("open", open);
  menu.setAttribute("aria-expanded", String(open));
  document.getElementById("content").inert = open;
}
menu.hidden = false;
menu.addEventListener("click", () => showMenu(!sidebar.classList.contains("open")));
sidebar.addEventListener("click", e => {
  if (e.target.closest("a")) showMenu(false);
});
small.addEventListener("change", () => showMenu(false));
window.addEventListener("pageshow", () => showMenu(false));

for (const button of document.querySelectorAll(".copy")) {
  if (!navigator.clipboard) break;
  button.hidden = false;
  button.addEventListener("click", async () => {
    const code = button.closest("pre").querySelector("code");
    try {
      await navigator.clipboard.writeText(code.textContent.trimEnd());
      button.textContent = "Copied";
    } catch {
      window.getSelection().selectAllChildren(code);
      button.textContent = "Selected";
    }
    setTimeout(() => { button.textContent = "Copy"; }, 1800);
  });
}

const links = [...document.querySelectorAll("#toc a")];
if (links.length) {
  const headings = links.map(a => document.getElementById(a.hash.slice(1)));
  function markSection() {
    const active = headings.findLastIndex(h => h.getBoundingClientRect().top <= 110);
    links.forEach((a, i) => {
      if (i === active) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    });
  }
  window.addEventListener("scroll", markSection, {passive:true});
  markSection();
}

const search = document.getElementById("search");
const opener = document.getElementById("open-search");
const input = search.querySelector("input");
const matches = document.getElementById("matches");
let sections;

function findSections() {
  if (!sections) return;
  const words = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) {
    matches.textContent = "Search by topic, task ID or function name.";
    return;
  }
  const results = [];
  for (const section of sections) {
    const heading = (section.guide + " " + section.title).toLowerCase();
    const body = section.text.toLowerCase();
    if (!words.every(word => heading.includes(word) || body.includes(word))) continue;
    const score = words.reduce((sum, word) => sum + (heading.includes(word) ? 5 : 0), 0);
    results.push({section, score});
  }
  matches.replaceChildren();
  if (!results.length) matches.textContent = "No matching sections.";
  for (const {section} of results.sort((a,b) => b.score - a.score).slice(0, 20)) {
    const a = document.createElement("a");
    a.href = section.url;
    const title = document.createElement("strong");
    title.textContent = section.guide === section.title ? section.title : section.guide + " · " + section.title;
    const preview = document.createElement("small");
    const start = Math.max(0, section.text.toLowerCase().indexOf(words[0]) - 30);
    preview.textContent = (start ? "…" : "") + section.text.slice(start, start + 140) +
      (section.text.length > start + 140 ? "…" : "");
    a.append(title, preview);
    matches.append(a);
  }
}

async function openSearch() {
  showMenu(false);
  search.showModal();
  input.select();
  if (!sections) {
    matches.textContent = "Loading documentation…";
    try {
      const response = await fetch("/search.json");
      if (!response.ok) throw new Error();
      sections = await response.json();
    } catch {
      matches.textContent = "Search is unavailable. Use the guide menu or reopen search to retry.";
      return;
    }
  }
  findSections();
}

opener.hidden = false;
opener.addEventListener("click", openSearch);
input.addEventListener("input", findSections);
matches.addEventListener("click", e => {
  if (e.target.closest("a")) search.close();
});
search.addEventListener("keydown", event => {
  const selected = document.activeElement;
  if (event.key === "Enter" && selected === input) {
    event.preventDefault();
    matches.querySelector("a")?.click();
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const down = event.key === "ArrowDown";
    if (selected === input) (down ? matches.firstElementChild : matches.lastElementChild)?.focus();
    else if (selected.parentElement === matches)
      ((down ? selected.nextElementSibling : selected.previousElementSibling) || input).focus();
  }
});
document.addEventListener("keydown", e => {
  if (search.open) return;
  if (e.key === "Escape" && sidebar.classList.contains("open")) {
    showMenu(false);
    menu.focus();
  }
  if (e.key === "/" && !e.metaKey && !e.altKey && !e.ctrlKey) {
    e.preventDefault();
    openSearch();
  }
});
