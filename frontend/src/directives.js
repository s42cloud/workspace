import { renderSafeHtml, renderSafeMarkdown, renderUnsafeHtml } from './utils.js';

// cache the last rendered value per element so that unrelated re-renders
// (e.g. from polling) do not rewrite innerHTML and reset user selection
function createRenderDirective(renderer) {
  const lastValues = new WeakMap();

  return {
    mounted(el, binding) {
      lastValues.set(el, binding.value);
      el.innerHTML = renderer(binding.value);
    },
    updated(el, binding) {
      if (binding.value === lastValues.get(el)) return;
      lastValues.set(el, binding.value);
      el.innerHTML = renderer(binding.value);
    }
  };
}

export default function directives() {
  return {
    install(app) {
      app.directive('safe-html', createRenderDirective(renderSafeHtml));

      app.directive('safe-markdown', createRenderDirective(renderSafeMarkdown));

      app.directive('unsafe-html', createRenderDirective(renderUnsafeHtml));
    }
  };
}
