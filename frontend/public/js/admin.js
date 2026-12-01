
/* Painel administrativo */
(function () {
  'use strict';

  /* Confirmações antes de ações destrutivas. */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-confirm]');
    if (!b) return;

    var only = b.getAttribute('data-confirm-select');

    if (
      only &&
      !(b.form && b.form.elements.status &&
        b.form.elements.status.value === only)
    ) return;

    if (!window.confirm(b.getAttribute('data-confirm'))) {
      e.preventDefault();
    }
  });

  /* Selecionar ou desmarcar produtos do Bling. */
  document.addEventListener('click', function (e) {
    var button = e.target.closest('[data-select-all], [data-clear-selection]');
    if (!button) return;

    var form = button.closest('form');
    if (!form) return;

    var checked = button.hasAttribute('data-select-all');

    form.querySelectorAll('.bling-product-check').forEach(function (checkbox) {
      checkbox.checked = checked;
    });
  });
})();

/* Reduz as imagens no navegador antes de enviar. */
(function () {
  'use strict';

  var MAX = 1600;

  function shrink(file) {
    if (
      !/^image\/(jpeg|png|webp)$/.test(file.type) ||
      file.size < 600 * 1024 ||
      !window.createImageBitmap
    ) {
      return Promise.resolve(file);
    }

    return createImageBitmap(file, {
      imageOrientation: 'from-image'
    }).then(function (bmp) {
      var k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas');

      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);

      c.getContext('2d').drawImage(
        bmp, 0, 0, c.width, c.height
      );

      return new Promise(function (ok) {
        c.toBlob(function (b) {
          ok(
            b && b.size < file.size
              ? new File(
                  [b],
                  file.name.replace(/\.\w+$/, '') + '.webp',
                  { type: 'image/webp' }
                )
              : file
          );
        }, 'image/webp', 0.82);
      });
    }).catch(function () {
      return file;
    });
  }

  document.addEventListener('submit', function (e) {
    var form = e.target;

    if (form.dataset.resized) return;

    var inputs = Array.prototype.filter.call(
      form.querySelectorAll('input[type=file][data-resize]'),
      function (i) {
        return i.files && i.files.length;
      }
    );

    if (!inputs.length || !window.DataTransfer) return;

    e.preventDefault();

    var submitter = e.submitter;
    if (submitter) submitter.disabled = true;

    Promise.all(inputs.map(function (input) {
      return Promise.all(
        Array.prototype.map.call(input.files, shrink)
      ).then(function (files) {
        var dt = new DataTransfer();

        files.forEach(function (f) {
          dt.items.add(f);
        });

        input.files = dt.files;
      });
    })).then(function () {
      form.dataset.resized = '1';

      if (submitter) submitter.disabled = false;

      form.requestSubmit(submitter || undefined);
    });
  });
})();
