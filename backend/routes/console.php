<?php

use Illuminate\Support\Facades\Artisan;

Artisan::command('wolfgladius:about', function () {
    $this->info('WolfGladius API foundation. Check docs/FINAL_SUBMISSION.md for implemented scope and limitations.');
})->purpose('Display the WolfGladius backend note');
