<?php

use Illuminate\Support\Facades\Route;

Route::view('/password/forgot', 'auth.password-forgot')->name('password.request');
Route::view('/password/reset/{token}', 'auth.password-reset')->name('password.reset');
