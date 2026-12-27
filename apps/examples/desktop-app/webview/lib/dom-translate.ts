import { rebrandText } from "./brand";
import { translate } from "./i18n";

/**
 * Applies the Russian dictionary to the live DOM.
 *
 * The upstream UI hard-codes English copy in ~200 components, so instead of a
 * `t()` call per string the translated DOM is produced by walking text nodes
 * and translatable attributes and rewriting exact matches. Untranslated strings
 * stay in English. Editable content (inputs, textareas, contenteditable),
 * script/style, and code blocks are never touched, and a `data-no-translate`
 * attribute opts any subtree out.
 */
const TEXT_ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"] as const;

/** Element text that is user content or code, never UI copy. */
const SKIPPED_TEXT_TAGS = new Set([
	"SCRIPT",
	"STYLE",
	"TEXTAREA",
	"INPUT",
	"CODE",
	"PRE",
]);

/**
 * Translates one string value and rebrands upstream copy, keeping the original
 * leading/trailing whitespace. Rebranding happens here (not in `translate`)
 * so a subtree can opt out with `data-no-translate` and keep the "Cline" name
 * where it refers to the upstream product.
 */
export function translateString(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) {
		return null;
	}
	const translated = rebrandText(translate(trimmed));
	return translated === trimmed ? null : raw.replace(trimmed, translated);
}

/** Subtrees a component opted out of translation. */
function isOptedOut(element: Element | null): boolean {
	if (!element) {
		return false;
	}
	return (
		element.closest("[contenteditable='true'], [data-no-translate]") !== null
	);
}

function skipsText(element: Element | null): boolean {
	if (!element) {
		return false;
	}
	return SKIPPED_TEXT_TAGS.has(element.tagName) || isOptedOut(element);
}

function translateTextNode(node: Text): void {
	if (skipsText(node.parentElement)) {
		return;
	}
	const raw = node.nodeValue;
	if (!raw) {
		return;
	}
	const next = translateString(raw);
	// Writing only when the value actually changes keeps the observer from
	// re-processing its own writes (translated text is not a dictionary key).
	if (next !== null && next !== raw) {
		node.nodeValue = next;
	}
}

function translateAttributes(element: Element): void {
	// Placeholders and aria-labels are UI chrome even on inputs and textareas,
	// whose values (text nodes) stay untouched through `skipsText`.
	if (isOptedOut(element)) {
		return;
	}
	for (const name of TEXT_ATTRIBUTES) {
		const value = element.getAttribute(name);
		if (!value) {
			continue;
		}
		const next = translateString(value);
		if (next !== null && next !== value) {
			element.setAttribute(name, next);
		}
	}
}

function translateTree(root: Node): void {
	if (root.nodeType === Node.TEXT_NODE) {
		translateTextNode(root as Text);
		return;
	}
	if (
		root.nodeType !== Node.ELEMENT_NODE &&
		root.nodeType !== Node.DOCUMENT_NODE
	) {
		return;
	}
	const rootElement =
		root.nodeType === Node.ELEMENT_NODE ? (root as Element) : null;
	if (rootElement && isOptedOut(rootElement)) {
		return;
	}
	if (rootElement) {
		translateAttributes(rootElement);
	}
	const walker = document.createTreeWalker(
		root,
		NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
		{
			acceptNode(node) {
				if (node.nodeType === Node.ELEMENT_NODE) {
					return isOptedOut(node as Element)
						? NodeFilter.FILTER_REJECT
						: NodeFilter.FILTER_ACCEPT;
				}
				return NodeFilter.FILTER_ACCEPT;
			},
		},
	);
	while (walker.nextNode()) {
		const node = walker.currentNode;
		if (node.nodeType === Node.TEXT_NODE) {
			translateTextNode(node as Text);
		} else {
			translateAttributes(node as Element);
		}
	}
}

/** Translates the document and keeps translating as React renders. */
export function startDomTranslation(): () => void {
	if (
		typeof document === "undefined" ||
		typeof MutationObserver === "undefined"
	) {
		return () => {};
	}
	translateTree(document.body);
	const observer = new MutationObserver((mutations) => {
		for (const mutation of mutations) {
			if (mutation.type === "characterData") {
				translateTextNode(mutation.target as Text);
			} else if (mutation.type === "attributes") {
				translateAttributes(mutation.target as Element);
			} else {
				for (const node of mutation.addedNodes) {
					translateTree(node);
				}
			}
		}
	});
	observer.observe(document.body, {
		subtree: true,
		childList: true,
		characterData: true,
		attributes: true,
		attributeFilter: [...TEXT_ATTRIBUTES],
	});
	return () => observer.disconnect();
}
